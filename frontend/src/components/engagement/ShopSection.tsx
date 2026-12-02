import { useRef, useState } from "react";
import { Check, Coins, RefreshCw, Snowflake, Store } from "lucide-react";
import { errorMessage } from "../../api/client";
import { buyItem, equipFrame, purchaseNonce, type ShopItem, type ShopState } from "../../api/engagement";
import { formatUzDate } from "../../lib/date";
import { Alert, Button, Card, Skeleton, cx, useToast } from "../ui";
import { FramedAvatar, SectionTitle, fmtNum } from "./shared";
import { useAuth } from "../../state/auth";

function priceLabel(item: ShopItem, balance: number) {
  if (item.blockedReason === "insufficient_coins") return `Yana ${fmtNum(item.price - balance)} coin kerak`;
  if (item.blockedReason === "max_owned") return `Ko'pi bilan ${item.maxOwned} ta`;
  return null;
}

export function ShopSection({
  shop,
  error,
  loading,
  onReload,
  onChange,
  me,
}: {
  shop: ShopState | null;
  error: string | null;
  loading: boolean;
  onReload: () => void;
  onChange: (s: ShopState) => void;
  me: { id: number; displayName: string };
}) {
  const toast = useToast();
  const { patchUser } = useAuth();
  const [busy, setBusy] = useState<string | null>(null);
  /** One nonce per pending attempt: a retry after a network error reuses it (no double charge). */
  const pending = useRef(new Map<string, string>());

  async function buy(item: ShopItem) {
    const nonce = pending.current.get(item.id) ?? purchaseNonce();
    pending.current.set(item.id, nonce);
    setBusy(item.id);
    try {
      const r = await buyItem(item.id, nonce);
      pending.current.delete(item.id);
      onChange(r.shop);
      patchUser({ balance: r.shop.balance, coins: r.shop.lifetimeCoins });
      toast({
        tone: item.kind === "streak_freeze" ? "streak" : "success",
        title: `${item.name} sotib olindi`,
        body: item.kind === "frame" ? "Endi uni taqishingiz mumkin." : `Sizda ${r.shop.streakFreeze.owned} ta muzlatgich bor.`,
      });
    } catch (e) {
      // A definite answer from the server ends this attempt; a network error keeps the nonce for the retry.
      if ((e as { status?: number }).status) pending.current.delete(item.id);
      toast({ tone: "danger", title: "Xarid amalga oshmadi", body: errorMessage(e) });
      onReload();
    } finally {
      setBusy(null);
    }
  }

  async function equip(item: ShopItem | null) {
    setBusy(item ? `equip:${item.id}` : "equip:none");
    try {
      onChange(await equipFrame(item ? item.id : null));
      toast({ tone: "success", title: item ? `${item.name} taqildi` : "Ramka olib qo'yildi" });
    } catch (e) {
      toast({ tone: "danger", title: "Bajarib bo'lmadi", body: errorMessage(e) });
    } finally {
      setBusy(null);
    }
  }

  const freeze = shop?.items.find((i) => i.kind === "streak_freeze");
  const frames = shop?.items.filter((i) => i.kind === "frame") ?? [];

  return (
    <section className="eng-section" aria-labelledby="eng-shop-title">
      <SectionTitle
        id="eng-shop-title"
        icon={<Store size={18} />}
        action={
          shop && (
            <span className="eng-wallet" title="Sarflash mumkin bo'lgan coinlar">
              <Coins size={16} aria-hidden />
              <span className="tabular">{fmtNum(shop.balance)}</span>
              <span className="eng-wallet__label">hamyonda</span>
            </span>
          )
        }
      >
        Do'kon
      </SectionTitle>

      {!shop ? (
        error && !loading ? (
          <Card>
            <div className="eng-error">
              <Alert tone="danger">Do'konni yuklab bo'lmadi: {error}</Alert>
              <Button variant="secondary" size="sm" icon={<RefreshCw size={14} aria-hidden />} onClick={onReload}>
                Qayta urinish
              </Button>
            </div>
          </Card>
        ) : (
          <div className="eng-skel" aria-busy="true">
            <Skeleton height={120} radius={16} />
            <Skeleton height={180} radius={16} />
          </div>
        )
      ) : (
        <>
          {freeze && (
            <Card className="eng-freeze">
              <span className="eng-freeze__icon" aria-hidden>
                <Snowflake size={28} />
              </span>
              <div className="eng-freeze__body">
                <h3>{freeze.name}</h3>
                <p className="muted">{freeze.description}.</p>
                <div className="eng-freeze__slots" aria-label={`Sizda ${freeze.owned} / ${freeze.maxOwned} ta muzlatgich`}>
                  {Array.from({ length: freeze.maxOwned }, (_, i) => (
                    <span key={i} className={cx("eng-slot", i < freeze.owned && "eng-slot--full")} aria-hidden>
                      <Snowflake size={14} />
                    </span>
                  ))}
                  <span className="eng-freeze__count tabular" aria-hidden>
                    {freeze.owned}/{freeze.maxOwned}
                  </span>
                </div>
                {shop.streakFreeze.recentUses[0] && (
                  <p className="eng-freeze__used">Oxirgi marta {formatUzDate(`${shop.streakFreeze.recentUses[0]}T12:00:00`, false)} kuni streakni saqlab qoldi.</p>
                )}
              </div>
              <div className="eng-freeze__buy">
                <Button
                  onClick={() => buy(freeze)}
                  loading={busy === freeze.id}
                  disabled={freeze.blockedReason !== null || (busy !== null && busy !== freeze.id)}
                  icon={<Coins size={16} aria-hidden />}
                  aria-label={`${freeze.name}ni ${freeze.price} coinga sotib olish`}
                >
                  {freeze.price}
                </Button>
                {priceLabel(freeze, shop.balance) && <span className="eng-hint">{priceLabel(freeze, shop.balance)}</span>}
              </div>
            </Card>
          )}

          <Card>
            <div className="eng-frames-head">
              <h3>Avatar ramkalari</h3>
              {shop.equippedFrame && (
                <Button variant="ghost" size="sm" loading={busy === "equip:none"} onClick={() => equip(null)}>
                  Ramkani olib qo'yish
                </Button>
              )}
            </div>
            <ul className="eng-frames">
              {frames.map((f) => (
                <li key={f.id} className={cx("eng-frame-card", f.equipped && "eng-frame-card--equipped")}>
                  <FramedAvatar name={me.displayName} id={me.id} frame={f.id} size="lg" />
                  <span className="eng-frame-card__name">{f.name}</span>
                  <span className="eng-frame-card__desc">{f.description}</span>
                  {f.owned > 0 ? (
                    f.equipped ? (
                      <span className="eng-frame-card__on">
                        <Check size={14} aria-hidden /> Taqilgan
                      </span>
                    ) : (
                      <Button
                        size="sm"
                        variant="soft"
                        block
                        loading={busy === `equip:${f.id}`}
                        disabled={busy !== null && busy !== `equip:${f.id}`}
                        onClick={() => equip(f)}
                      >
                        Taqish
                      </Button>
                    )
                  ) : (
                    <>
                      <Button
                        size="sm"
                        variant="secondary"
                        block
                        icon={<Coins size={14} aria-hidden />}
                        loading={busy === f.id}
                        disabled={f.blockedReason !== null || (busy !== null && busy !== f.id)}
                        onClick={() => buy(f)}
                        aria-label={`${f.name}ni ${f.price} coinga sotib olish`}
                      >
                        {f.price}
                      </Button>
                      {f.blockedReason === "insufficient_coins" && (
                        <span className="eng-hint">{priceLabel(f, shop.balance)}</span>
                      )}
                    </>
                  )}
                </li>
              ))}
            </ul>
            <p className="eng-note">
              Xaridlar reytingingizni tushirmaydi: daraja jami topilgan coinlar ({fmtNum(shop.lifetimeCoins)}) bo'yicha
              hisoblanadi.
            </p>
          </Card>
        </>
      )}
    </section>
  );
}
