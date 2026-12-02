/**
 * Per-course glossary for the "Xotira" (memory match) game: short English term/definition
 * pairs derived from each topic's summary. Keyed by course slug, then by the topic's
 * YouTube video id (stable even if topics are reordered or retitled).
 *
 * Rules for entries: terms are unique across the whole course, and no definition should
 * fit another term of the same course, so a pairing is never ambiguous.
 */

export interface GlossaryPair {
  term: string;
  definition: string;
}

const p = (term: string, definition: string): GlossaryPair => ({ term, definition });

const AI_AGENTS_GLOSSARY: Record<string, GlossaryPair[]> = {
  // 1. What are AI agents?
  "3zgm60bXmQk": [
    p("AI agent", "An LLM-powered system that can take actions, not only generate text"),
    p("Environment", "The space an agent works in, e.g. a travel booking system"),
    p("Sensors", "Read the current state of the agent's environment"),
    p("Actuators", "Carry out actions that change the environment"),
    p("LLM (in an agent)", "Provides the reasoning: interprets the request and decides which tools to call"),
  ],
  // 2. Which AI agent framework to use
  "ODwF-EZo_O8": [
    p("Agentic framework", "A platform of ready-made components for building and managing agents"),
    p("AutoGen", "Open-source framework for experimenting with event-driven multi-agent apps"),
    p("Semantic Kernel", "Enterprise-ready SDK for building production AI applications"),
    p("Azure AI Agent Service", "Managed cloud service for building, deploying and scaling agents"),
  ],
  // 3. How to design good AI agents
  m9lM8qqoOEA: [
    p("Space principle", "Connect people, events and knowledge; be easy to find, work in the background"),
    p("Time principle", "Reflect on the past, act in the present, anticipate the future"),
    p("Transparency", "Tell users that AI is involved and how it works"),
    p("Control", "Let users customize the agent, set preferences and correct it"),
    p("Consistency", "A predictable experience built on familiar interaction patterns"),
  ],
  // 4. What is agentic RAG?
  WcjAARvdL7I: [
    p("RAG", "Retrieval-Augmented Generation: add retrieved documents to the prompt"),
    p("Basic RAG", "Retrieves once, then answers in a single pass"),
    p("Agentic RAG", "The LLM plans, queries sources, evaluates results and repeats until it can answer"),
    p("Query refinement", "Rewriting a search query when the first results are poor"),
    p("Agentic RAG trade-off", "More model calls mean more latency and cost"),
  ],
  // 5. Tool use design pattern
  "vieRiPRx-gI": [
    p("Tool use pattern", "A design pattern where the model calls external tools such as APIs"),
    p("Function call", "The model's reply naming a tool and the arguments to use"),
    p("JSON schema", "Common format for describing a tool's name, description and parameters"),
    p("Tool execution", "Done by your application, not the model; the result goes back to the model"),
    p("Tool permissions", "Limiting what each tool is allowed to do, for security"),
  ],
  // 6. Deploying AI agents into production
  l4TP6IyJxmQ: [
    p("Trace", "A full agent task recorded from start to finish"),
    p("Span", "One step inside a trace, such as a model call or a tool call"),
    p("Offline evaluation", "Testing an agent on test datasets before you deploy"),
    p("Online evaluation", "Watching how the agent behaves with real users"),
    p("Model routing", "Sending each request to the right model, e.g. small models for simple tasks"),
    p("Response caching", "Reusing answers to frequent requests to cut cost"),
  ],
  // 7. Context engineering
  F5zqRV7gEag: [
    p("Context engineering", "Serving the right information and tools to an agent at the right time"),
    p("Prompt engineering", "Writing a good static set of instructions"),
    p("Context window", "The model's limited space for instructions, knowledge, tools and history"),
    p("Scratchpad", "Notes an agent writes for itself to use in later steps"),
    p("Context poisoning", "A hallucination gets stored in the context and reused"),
    p("Context clash", "Conflicting pieces of information in the context"),
  ],
  // 8. Agentic protocols (MCP, A2A, NLWeb)
  "X-Dh9R3Opn8": [
    p("MCP", "Model Context Protocol: an open standard for giving models tools and context"),
    p("MCP server", "Exposes tools, resources and prompts to MCP clients"),
    p("A2A", "Agent to Agent: lets agents from different vendors discover each other and delegate tasks"),
    p("Agent Card", "Describes an agent's capabilities in A2A"),
    p("NLWeb", "Gives a website a natural language interface over its content"),
  ],
  // 9. Building effective (trustworthy) AI agents
  iZKkMEGBCUQ: [
    p("System message", "Instructions that define the agent's role, tasks, tone and limits"),
    p("Prompt injection", "Malicious input that tries to override the agent's instructions"),
    p("Least privilege", "Giving each agent only the access it really needs"),
    p("Human-in-the-loop", "A person reviews or approves important actions before the agent acts"),
    p("Cascading errors", "A mistake in one step that spreads to the next steps"),
  ],
  // 10. Multi-agent systems
  V6HpE9hZEx0: [
    p("Multi-agent pattern", "Several AI agents working together toward a common goal"),
    p("Specialized agent", "Focuses on one task, such as booking flights or checking a budget"),
    p("Fault tolerance", "One agent failing does not stop the whole system"),
    p("Hand-off", "One agent passes the task on to another agent"),
    p("Group chat", "Agents talk to each other in one shared conversation"),
  ],
  // 11. Planning design pattern
  kPfJ2BrBCMY: [
    p("Planning pattern", "Helps an agent finish tasks too big for a single step"),
    p("Task decomposition", "Breaking a goal into smaller, manageable subtasks"),
    p("Structured output", "A plan in a machine-readable format such as JSON"),
    p("Iterative planning", "Adjusting the plan when a step fails or the situation changes"),
  ],
  // 12. Agent memory
  QrYbHesIxpw: [
    p("Working memory", "Holds information for the task at hand"),
    p("Short-term memory", "Keeps context within a single session"),
    p("Long-term memory", "Persists across sessions"),
    p("Episodic memory", "Records the steps and outcomes of past tasks"),
    p("Entity memory", "Facts about specific people, places and things"),
    p("Vector database", "Stores memories so they can be found again by semantic search"),
  ],
  // 13. How can AI agents improve? (metacognition)
  His9R6gw6Ec: [
    p("Metacognition", "Thinking about thinking"),
    p("Self-reflection", "The agent evaluates its own reasoning and results"),
    p("Self-correction", "Noticing a mistake and changing strategy, e.g. trying another tool"),
    p("Feedback loop", "Using a user's reactions to improve the next suggestions"),
  ],
  // 14. Computer use agents (CUA)
  zr_DuUzFEd4: [
    p("Computer use agent (CUA)", "Operates a computer like a person: screen, mouse and keyboard"),
    p("Observe-decide-act loop", "Look at a screenshot, reason about it, click or type, repeat"),
    p("Browser agent", "A CUA that works only inside a web browser"),
    p("Desktop agent", "A CUA that controls a full desktop environment"),
    p("Virtual machine isolation", "Running the agent in a separate machine to limit the damage it can do"),
  ],
};

/** course slug -> video id -> pairs. */
export const GLOSSARIES: Record<string, Record<string, GlossaryPair[]>> = {
  "ai-agents-for-beginners": AI_AGENTS_GLOSSARY,
};

/** YouTube video id from a stored video_url ("https://www.youtube.com/watch?v=<id>"), else null. */
export function videoIdOf(videoUrl: string): string | null {
  try {
    const url = new URL(videoUrl);
    if (url.hostname.endsWith("youtu.be")) return url.pathname.slice(1) || null;
    return url.searchParams.get("v");
  } catch {
    return null;
  }
}

/** The glossary pairs of one topic (empty when the course or topic has no glossary). */
export function topicGlossary(courseSlug: string, videoUrl: string): GlossaryPair[] {
  const course = GLOSSARIES[courseSlug];
  if (!course) return [];
  const id = videoIdOf(videoUrl);
  return (id && course[id]) || [];
}

export function hasGlossary(courseSlug: string): boolean {
  return courseSlug in GLOSSARIES;
}
