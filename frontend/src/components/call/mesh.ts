import type { CallSignalData } from "../../api/calls";

/*
 * WebRTC full mesh for a live room: one RTCPeerConnection per other participant,
 * negotiated with the "perfect negotiation" pattern
 * (https://w3c.github.io/webrtc-pc/#perfect-negotiation-example).
 *
 * - The newcomer calls connect() for everyone already in the room; existing members
 *   create their side lazily when the first signal arrives (no initial glare).
 * - polite/impolite is decided by comparing socket ids, so both ends agree.
 * - Outgoing media uses one audio and one video sender per peer: switching camera <->
 *   screen or turning the camera off is a replaceTrack(); a new sender (e.g. screen share
 *   from an audio-only participant) triggers renegotiation via negotiationneeded.
 * - ICE failures trigger restartIce() (also after a few seconds in "disconnected").
 */

export type PeerConnState = RTCPeerConnectionState;

export interface PeerSnapshot {
  socketId: string;
  /** Remote media (null until the first track arrives). A new object whenever tracks change. */
  stream: MediaStream | null;
  state: PeerConnState;
}

interface Peer {
  id: string;
  pc: RTCPeerConnection;
  polite: boolean;
  makingOffer: boolean;
  ignoreOffer: boolean;
  settingRemoteAnswer: boolean;
  /** Signals and sender updates are applied one at a time. */
  queue: Promise<void>;
  stream: MediaStream | null;
  restartTimer: number | undefined;
}

export interface CallMeshOptions {
  selfId: string;
  iceServers: RTCIceServer[];
  send: (to: string, data: CallSignalData) => void;
  /** Peers, streams or connection states changed. */
  onChange: () => void;
}

const DISCONNECTED_RESTART_MS = 4000;
type Kind = "audio" | "video";

export class CallMesh {
  readonly selfId: string;
  readonly #iceServers: RTCIceServer[];
  readonly #send: CallMeshOptions["send"];
  readonly #onChange: () => void;
  readonly #peers = new Map<string, Peer>();
  readonly #localStream = new MediaStream();
  #tracks: Record<Kind, MediaStreamTrack | null> = { audio: null, video: null };
  #closed = false;

  constructor(opts: CallMeshOptions) {
    this.selfId = opts.selfId;
    this.#iceServers = opts.iceServers;
    this.#send = opts.send;
    this.#onChange = opts.onChange;
  }

  /** Current peers, for rendering. */
  snapshot(): PeerSnapshot[] {
    return [...this.#peers.values()].map((p) => ({ socketId: p.id, stream: p.stream, state: p.pc.connectionState }));
  }

  /** What we send to everyone: the mic track and the camera OR screen track (null = nothing). */
  setLocalTracks(audio: MediaStreamTrack | null, video: MediaStreamTrack | null): void {
    if (this.#closed) return;
    this.#tracks = { audio, video };
    for (const t of this.#localStream.getTracks()) this.#localStream.removeTrack(t);
    if (audio) this.#localStream.addTrack(audio);
    if (video) this.#localStream.addTrack(video);
    for (const peer of this.#peers.values()) this.#enqueue(peer, () => this.#applyOutgoing(peer));
  }

  /** We are the newcomer: open a connection to someone already in the room. */
  connect(socketId: string): void {
    if (this.#closed || socketId === this.selfId) return;
    this.#ensure(socketId, true);
  }

  handleSignal(from: string, data: CallSignalData): void {
    if (this.#closed || from === this.selfId) return;
    const peer = this.#ensure(from, false);
    this.#enqueue(peer, () => this.#process(peer, data));
  }

  removePeer(socketId: string): void {
    const peer = this.#peers.get(socketId);
    if (!peer) return;
    this.#peers.delete(socketId);
    window.clearTimeout(peer.restartTimer);
    peer.pc.onnegotiationneeded = null;
    peer.pc.onicecandidate = null;
    peer.pc.ontrack = null;
    peer.pc.onconnectionstatechange = null;
    try {
      peer.pc.close();
    } catch {
      /* already closed */
    }
    this.#onChange();
  }

  /** Close every connection. Local tracks are owned by the caller and are not stopped. */
  close(): void {
    if (this.#closed) return;
    for (const id of [...this.#peers.keys()]) this.removePeer(id);
    this.#closed = true;
  }

  /* ------------------------------------------------------------------ internals */

  #enqueue(peer: Peer, task: () => Promise<void>): void {
    peer.queue = peer.queue.then(task).catch((err: unknown) => {
      if (!this.#closed && this.#peers.get(peer.id) === peer) console.warn("[call] peer", peer.id, err);
    });
  }

  #ensure(id: string, initiator: boolean): Peer {
    const existing = this.#peers.get(id);
    if (existing) return existing;
    const pc = new RTCPeerConnection({ iceServers: this.#iceServers });
    const peer: Peer = {
      id,
      pc,
      polite: this.selfId < id,
      makingOffer: false,
      ignoreOffer: false,
      settingRemoteAnswer: false,
      queue: Promise.resolve(),
      stream: null,
      restartTimer: undefined,
    };
    this.#peers.set(id, peer);

    pc.onnegotiationneeded = async () => {
      try {
        peer.makingOffer = true;
        await pc.setLocalDescription();
        if (pc.localDescription) this.#send(id, { description: pc.localDescription.toJSON() as { type: RTCSdpType; sdp?: string } });
      } catch (err) {
        if (!this.#closed) console.warn("[call] offer failed", err);
      } finally {
        peer.makingOffer = false;
      }
    };
    pc.onicecandidate = ({ candidate }) => {
      // The end-of-candidates marker is not needed by the other side.
      if (candidate) this.#send(id, { candidate: candidate.toJSON() });
    };
    pc.ontrack = ({ track }) => {
      const tracks = new Set(peer.stream?.getTracks() ?? []);
      if (tracks.has(track)) return;
      tracks.add(track);
      peer.stream = new MediaStream([...tracks]);
      track.addEventListener("ended", () => {
        if (!peer.stream?.getTracks().includes(track)) return;
        peer.stream = new MediaStream(peer.stream.getTracks().filter((t) => t !== track));
        this.#onChange();
      });
      this.#onChange();
    };
    pc.onconnectionstatechange = () => {
      const state = pc.connectionState;
      window.clearTimeout(peer.restartTimer);
      if (state === "failed") {
        pc.restartIce();
      } else if (state === "disconnected") {
        // Often recovers by itself (network blip); restart if it doesn't.
        peer.restartTimer = window.setTimeout(() => {
          if (pc.connectionState === "disconnected" || pc.connectionState === "failed") pc.restartIce();
        }, DISCONNECTED_RESTART_MS);
      }
      this.#onChange();
    };

    // Outgoing media. addTrack() transceivers are reused for the remote offer's m-lines;
    // the newcomer also asks to RECEIVE audio+video when it has nothing to send, so the
    // offer always carries both m-lines.
    for (const kind of ["audio", "video"] as const) {
      const track = this.#tracks[kind];
      if (track) pc.addTrack(track, this.#localStream);
      else if (initiator) pc.addTransceiver(kind, { direction: "recvonly" });
    }
    this.#onChange();
    return peer;
  }

  async #process(peer: Peer, data: CallSignalData): Promise<void> {
    const { pc } = peer;
    if ("description" in data) {
      const description = data.description;
      const readyForOffer = !peer.makingOffer && (pc.signalingState === "stable" || peer.settingRemoteAnswer);
      const collision = description.type === "offer" && !readyForOffer;
      peer.ignoreOffer = !peer.polite && collision;
      if (peer.ignoreOffer) return;
      peer.settingRemoteAnswer = description.type === "answer";
      try {
        await pc.setRemoteDescription(description); // the polite side rolls back implicitly
      } finally {
        peer.settingRemoteAnswer = false;
      }
      if (description.type === "offer") {
        await pc.setLocalDescription();
        if (pc.localDescription) this.#send(peer.id, { description: pc.localDescription.toJSON() as { type: RTCSdpType; sdp?: string } });
      }
      // The offer may have created transceivers our current tracks should use.
      await this.#applyOutgoing(peer);
    } else if (data.candidate) {
      try {
        await pc.addIceCandidate(data.candidate);
      } catch (err) {
        if (!peer.ignoreOffer) throw err;
      }
    }
  }

  /** Point the audio/video senders at the current local tracks (renegotiates only when needed). */
  async #applyOutgoing(peer: Peer): Promise<void> {
    const { pc } = peer;
    if (pc.signalingState === "closed") return;
    for (const kind of ["audio", "video"] as const) {
      const track = this.#tracks[kind];
      const candidates = pc
        .getTransceivers()
        .filter((t) => t.currentDirection !== "stopped" && t.direction !== "stopped" && t.receiver.track.kind === kind);
      const transceiver =
        candidates.find((t) => t.sender.track !== null) ?? candidates.find((t) => t.mid !== null) ?? candidates[0];
      if (!transceiver) {
        if (track) pc.addTransceiver(track, { direction: "sendrecv", streams: [this.#localStream] });
        continue;
      }
      if (transceiver.sender.track !== track) await transceiver.sender.replaceTrack(track);
      if (track) {
        if (transceiver.direction === "recvonly") transceiver.direction = "sendrecv";
        else if (transceiver.direction === "inactive") transceiver.direction = "sendonly";
        transceiver.sender.setStreams?.(this.#localStream);
      }
    }
  }
}
