import type { Db } from "./index.ts";
import { tx } from "./index.ts";
import type { GeneratedQuestion } from "../context.ts";

/**
 * "AI Agents for Beginners" (Microsoft, YouTube playlist PLlrxD0HtieHgKcRjd5-8DT9TbwdlDO-OC).
 * The first playlist entry (the 1:04:28 full-course video) is intentionally left out; the
 * remaining short lessons follow in playlist order. Course content is in English.
 */
export interface AiCourseTopic {
  videoId: string;
  title: string;
  durationSec: number;
  summary: string;
  fallbackQuiz: GeneratedQuestion[];
}

const q = (question: string, options: string[], correctIndex: number, explanation: string): GeneratedQuestion => ({
  question,
  options,
  correctIndex,
  explanation,
});

export const AI_AGENTS_PLAYLIST_ID = "PLlrxD0HtieHgKcRjd5-8DT9TbwdlDO-OC";

export const youtubeWatchUrl = (videoId: string) => `https://www.youtube.com/watch?v=${videoId}`;

export const AI_AGENTS_COURSE = {
  slug: "ai-agents-for-beginners",
  title: "AI Agents for Beginners",
  description:
    "A practical introduction to building AI agents, based on Microsoft's \"AI Agents for Beginners\" video series. " +
    "Learn what agents are, how to choose a framework, and the core agentic design patterns: tool use, agentic RAG, " +
    "planning, multi-agent systems and metacognition. Later lessons cover context engineering, memory, agentic " +
    "protocols (MCP, A2A, NLWeb), computer use agents, and running trustworthy agents in production.",
  level: "beginner",
  coverUrl: "https://i.ytimg.com/vi/3zgm60bXmQk/maxresdefault.jpg",
  topics: [
    {
      videoId: "3zgm60bXmQk",
      title: "What are AI agents?",
      durationSec: 357,
      summary:
        "This lesson introduces AI agents: systems that let a large language model (LLM) go beyond generating text " +
        "and actually perform actions, by giving it access to tools and knowledge. You will learn the parts of an " +
        "agent: the environment it works in (for example, a travel booking system), sensors that read the current " +
        "state of that environment, and actuators that carry out actions which change it. The LLM provides the " +
        "reasoning: it interprets the user's request, decides which tools to call and in what order, and uses the " +
        "results to complete the task. The video also covers when agents are a good fit, such as open-ended " +
        "problems and multi-step tasks where the exact steps cannot be hard-coded in advance, what you need to " +
        "start building one, and finishes with a short code sample and demonstration.",
      fallbackQuiz: [
        q(
          "Which statement best describes an AI agent?",
          [
            "A chatbot that only answers from its training data",
            "A system that lets an LLM perform actions by giving it access to tools and knowledge",
            "A database that stores user prompts",
            "A rule-based script with no language model",
          ],
          1,
          "Agents extend an LLM so it can take actions using tools and knowledge, not just generate text.",
        ),
        q(
          "In an AI agent, what is the \"environment\"?",
          [
            "The programming language used to build the agent",
            "The GPU the model runs on",
            "The defined space where the agent operates, such as a travel booking system",
            "The user's web browser history",
          ],
          2,
          "The environment is the space the agent works in and acts upon.",
        ),
        q(
          "What is the role of an agent's sensors?",
          [
            "To gather information and read the current state of the environment",
            "To train the language model",
            "To encrypt the agent's messages",
            "To display the user interface",
          ],
          0,
          "Sensors let the agent perceive the environment's current state.",
        ),
        q(
          "What do an agent's actuators do?",
          [
            "Store long-term memories",
            "Measure the model's accuracy",
            "Translate the prompt into another language",
            "Perform actions that change the state of the environment",
          ],
          3,
          "Actuators are how the agent acts on its environment, for example booking a room.",
        ),
        q(
          "Which kind of problem is a good fit for an AI agent?",
          [
            "A fixed calculation that never changes",
            "An open-ended, multi-step task where the steps cannot be hard-coded in advance",
            "Displaying a static web page",
            "Sorting a small list of numbers",
          ],
          1,
          "Agents shine when the LLM must decide the steps dynamically, which fixed code cannot do well.",
        ),
        q(
          "What does the LLM contribute inside an agent?",
          [
            "Only the network connection",
            "Permanent storage for files",
            "Reasoning: understanding the request and deciding which actions or tools to use",
            "Hardware drivers for the computer",
          ],
          2,
          "The LLM is the reasoning engine that plans and chooses actions.",
        ),
        q(
          "Why do agents need access to tools?",
          [
            "So they can do things beyond generating text, such as calling APIs or searching data",
            "To make the model's answers shorter",
            "Because LLMs cannot read text without tools",
            "To avoid needing any instructions",
          ],
          0,
          "Tools let the agent take real actions and fetch information it does not have.",
        ),
      ],
    },
    {
      videoId: "ODwF-EZo_O8",
      title: "Which AI agent framework to use",
      durationSec: 501,
      summary:
        "This lesson explains what agentic frameworks are and why developers use them. An AI agent framework is a " +
        "software platform that simplifies creating, deploying and managing agents by providing ready-made " +
        "components, abstractions and tools, so you do not have to build everything from scratch. Frameworks help " +
        "with common needs such as connecting the model to tools, managing conversation state, and coordinating " +
        "several agents that work together. The video compares Microsoft options: AutoGen, an open-source framework " +
        "for experimenting with event-driven, multi-agent applications; Semantic Kernel, an enterprise-ready SDK " +
        "for building production AI applications; and Azure AI Agent Service, a managed cloud service for " +
        "building, deploying and scaling agents. You will learn how to choose a framework by looking at your use " +
        "case, the level of control you need, and how you plan to deploy and integrate the agent.",
      fallbackQuiz: [
        q(
          "What is an AI agent framework?",
          [
            "A type of GPU used for training",
            "A platform that simplifies creating, deploying and managing AI agents",
            "A dataset of example prompts",
            "A web browser extension",
          ],
          1,
          "Frameworks provide components and abstractions that make building agents easier.",
        ),
        q(
          "Why do developers use agentic frameworks?",
          [
            "To avoid ever writing code",
            "Because LLMs cannot be called without them",
            "To reuse ready-made components for tools, state and agent coordination instead of building from scratch",
            "To make models run without electricity",
          ],
          2,
          "Frameworks save effort by handling common agent infrastructure.",
        ),
        q(
          "Which framework is described as open-source and focused on experimenting with event-driven, multi-agent applications?",
          ["AutoGen", "Microsoft Excel", "Azure Blob Storage", "Visual Studio Code"],
          0,
          "AutoGen is Microsoft's open-source framework for multi-agent experimentation.",
        ),
        q(
          "What is Semantic Kernel best described as?",
          [
            "A video editing tool",
            "An operating system kernel",
            "A vector database",
            "An enterprise-ready SDK for building production AI applications",
          ],
          3,
          "Semantic Kernel is an SDK aimed at production, enterprise AI apps.",
        ),
        q(
          "What does Azure AI Agent Service provide?",
          [
            "A managed cloud service for building, deploying and scaling agents",
            "A free offline LLM",
            "A spreadsheet template",
            "A replacement for all programming languages",
          ],
          0,
          "It is a hosted service, so you do not manage the agent infrastructure yourself.",
        ),
        q(
          "What should drive your choice of framework?",
          [
            "Whichever has the longest name",
            "Your use case, the control you need and how you plan to deploy the agent",
            "Always the newest one released",
            "The color of its logo",
          ],
          1,
          "The right framework depends on your requirements, not popularity alone.",
        ),
        q(
          "Which common need do agent frameworks typically help with?",
          [
            "Designing a company logo",
            "Replacing the language model",
            "Connecting the model to tools and coordinating multiple agents",
            "Increasing screen resolution",
          ],
          2,
          "Tool integration and multi-agent coordination are core framework features.",
        ),
      ],
    },
    {
      videoId: "m9lM8qqoOEA",
      title: "How to design good AI agents",
      durationSec: 324,
      summary:
        "This lesson covers what makes a good AI agent and the principles for designing one, based on Microsoft's " +
        "agentic design principles. They are organized in three parts. Space: the agent should connect people, " +
        "events and knowledge, and be easy to find while working in the background. Time: the agent should reflect " +
        "on the past, act in the present and anticipate the future, adapting as the user's needs change. Core: " +
        "embrace uncertainty while establishing trust. Trust is built through transparency (tell users that AI is " +
        "involved and how it works), control (let users customize the agent, set preferences and correct it) and " +
        "consistency (a predictable experience using familiar interaction patterns). The video shows examples of " +
        "applying these principles so the agent supports people rather than replacing them.",
      fallbackQuiz: [
        q(
          "What are the three parts of Microsoft's agentic design principles?",
          ["Input, Output, Storage", "Space, Time and Core", "Model, Data, Server", "Frontend, Backend, Database"],
          1,
          "The principles are grouped into Space, Time and Core.",
        ),
        q(
          "According to the \"Space\" principle, what should an agent do?",
          [
            "Connect people, events and knowledge",
            "Work only when the user is offline",
            "Replace all human collaboration",
            "Store data in outer space",
          ],
          0,
          "Space is about the agent connecting people, events and knowledge.",
        ),
        q(
          "What does the \"Time\" principle ask of an agent?",
          [
            "To respond as slowly as possible",
            "To ignore earlier interactions",
            "To reflect on the past, act in the present and anticipate the future",
            "To work only during business hours",
          ],
          2,
          "The agent should learn from the past and adapt to future needs.",
        ),
        q(
          "What does the \"Core\" principle emphasize?",
          [
            "Using as many models as possible",
            "Hiding uncertainty from the user",
            "Maximizing CPU usage",
            "Embracing uncertainty while establishing trust",
          ],
          3,
          "Core is about handling uncertainty while building user trust.",
        ),
        q(
          "Which practice supports transparency?",
          [
            "Telling users that AI is involved and how it works",
            "Hiding that responses come from an AI",
            "Removing all settings",
            "Changing the interface every day",
          ],
          0,
          "Transparency means being open about the AI's role and behavior.",
        ),
        q(
          "What does the \"control\" guideline give users?",
          [
            "Access to the model's source weights",
            "The ability to customize the agent, set preferences and correct it",
            "Control over other users' accounts",
            "Nothing: the agent decides everything",
          ],
          1,
          "Users should be able to shape and correct the agent's behavior.",
        ),
        q(
          "How does consistency help an agent's design?",
          [
            "It makes the agent answer the same text to every question",
            "It removes the need for testing",
            "It gives a predictable experience using familiar interaction patterns",
            "It forces users to learn a new interface each time",
          ],
          2,
          "Consistent, familiar experiences make agents easier to trust and use.",
        ),
      ],
    },
    {
      videoId: "WcjAARvdL7I",
      title: "What Is agentic RAG?",
      durationSec: 438,
      summary:
        "This lesson explains agentic Retrieval-Augmented Generation (agentic RAG) and how it differs from basic " +
        "RAG. In basic RAG, the system retrieves relevant documents once, adds them to the prompt, and the model " +
        "generates an answer in a single pass. In agentic RAG, the LLM takes an active role: it plans the next " +
        "steps, decides which sources or tools to query, rewrites or refines its queries, evaluates the results, " +
        "and repeats this loop until it has enough information for a good answer. This iterative, self-correcting " +
        "approach handles complex, multi-step questions better and can recover from poor first results. The video " +
        "also discusses how to use agentic RAG in your own applications and its trade-offs: more model calls mean " +
        "more latency and cost, and the agent still works within the tools and boundaries that developers define.",
      fallbackQuiz: [
        q(
          "What does RAG stand for?",
          [
            "Rapid Agent Generation",
            "Random Answer Guessing",
            "Retrieval-Augmented Generation",
            "Recursive Algorithm Graph",
          ],
          2,
          "RAG retrieves external information to augment what the model generates.",
        ),
        q(
          "How does basic RAG usually work?",
          [
            "It retrieves documents once, adds them to the prompt and generates an answer",
            "It trains a new model for every question",
            "It never uses external documents",
            "It asks the user to search manually",
          ],
          0,
          "Basic RAG is a single retrieve-then-generate pass.",
        ),
        q(
          "What is the key difference in agentic RAG?",
          [
            "It uses no language model",
            "The LLM iteratively plans, queries, evaluates results and refines until the answer is good enough",
            "It only works with images",
            "It retrieves exactly one document and stops",
          ],
          1,
          "Agentic RAG adds an iterative reasoning loop over retrieval.",
        ),
        q(
          "Why can agentic RAG handle complex questions better?",
          [
            "Because it ignores sources",
            "Because it always gives shorter answers",
            "Because it caches every answer forever",
            "Because it can break the problem into steps and refine its queries when results are poor",
          ],
          3,
          "Multi-step reasoning and self-correction help with complex questions.",
        ),
        q(
          "What is a trade-off of agentic RAG compared to basic RAG?",
          [
            "More model calls can increase latency and cost",
            "It can never access external data",
            "It cannot answer any questions",
            "It requires no developer setup at all",
          ],
          0,
          "Iterative loops mean more calls, which cost time and money.",
        ),
        q(
          "In agentic RAG, what does the agent do after receiving retrieval results?",
          [
            "Always returns them unchanged",
            "Deletes them",
            "Evaluates whether they are sufficient and decides whether to search again",
            "Sends them to another user",
          ],
          2,
          "Evaluating results and deciding the next step is the agentic part.",
        ),
        q(
          "Who defines the limits an agentic RAG system works within?",
          [
            "Nobody: it has no limits",
            "The developers, through the tools and boundaries they provide",
            "The end user's browser",
            "The internet service provider",
          ],
          1,
          "The agent acts autonomously, but only within developer-defined tools and constraints.",
        ),
      ],
    },
    {
      videoId: "vieRiPRx-gI",
      title: "What Is the Agent Tool Use Design Pattern?",
      durationSec: 375,
      summary:
        "This lesson explains the tool use design pattern, which lets an LLM interact with external tools to get " +
        "things done. Developers describe each tool to the model with a name, a description and its parameters, " +
        "usually as a JSON schema. When a request needs a tool, the model responds with a function call: the tool " +
        "name and the arguments to use. Your application, not the model, then executes the function, for example " +
        "calling a weather API or querying a database, and sends the result back so the model can produce its final " +
        "answer. This lets agents fetch live information, run code and automate workflows. The video also covers " +
        "what to plan for when giving agents tools: clear tool descriptions, error handling when a call fails, and " +
        "security, such as limiting what each tool is allowed to do.",
      fallbackQuiz: [
        q(
          "What does the tool use design pattern allow an LLM to do?",
          [
            "Interact with external tools such as APIs to complete tasks",
            "Train itself without data",
            "Run without any prompt",
            "Replace the operating system",
          ],
          0,
          "Tool use connects the model to external capabilities.",
        ),
        q(
          "How do developers usually describe a tool to the model?",
          [
            "With a screenshot of the tool",
            "With a name, a description and its parameters, often as a JSON schema",
            "By uploading the tool's source code",
            "They do not; the model guesses",
          ],
          1,
          "A clear schema tells the model what the tool does and what arguments it takes.",
        ),
        q(
          "What does the model return when it decides a tool is needed?",
          [
            "The final answer only",
            "An error message",
            "A function call: the tool name and the arguments to use",
            "A new system prompt",
          ],
          2,
          "The model requests a call; it specifies which function and with what arguments.",
        ),
        q(
          "Who actually executes the tool function?",
          [
            "The LLM runs it inside its weights",
            "The end user by hand",
            "Nobody; it is simulated",
            "The application that hosts the agent",
          ],
          3,
          "The model only requests the call; your code runs it and returns the result.",
        ),
        q(
          "What happens after the tool returns its result?",
          [
            "The result is sent back to the model so it can produce the final answer",
            "The conversation ends immediately",
            "The result is discarded",
            "The tool is deleted",
          ],
          0,
          "The model uses the tool output to complete its response.",
        ),
        q(
          "Which is a good security practice when giving agents tools?",
          [
            "Give every tool full admin access",
            "Limit what each tool is allowed to do",
            "Let the model write and run any code without checks",
            "Share API keys inside the prompt",
          ],
          1,
          "Least privilege reduces the damage if the agent is misled.",
        ),
        q(
          "Why should you plan for error handling with tool calls?",
          [
            "Tools never fail, so it is not needed",
            "To make responses slower",
            "Because external calls can fail and the agent must respond gracefully",
            "To prevent the model from using tools",
          ],
          2,
          "APIs time out or return errors; the agent needs a way to handle that.",
        ),
      ],
    },
    {
      videoId: "l4TP6IyJxmQ",
      title: "How to deploy AI agents into production",
      durationSec: 355,
      summary:
        "This lesson covers what it takes to move AI agents from a prototype into production. The key is " +
        "observability: recording traces, which represent a full agent task from start to finish, made up of spans, " +
        "which are the individual steps such as a model call or a tool call. With this data you can monitor metrics " +
        "like latency, cost, errors, user feedback and answer accuracy. Evaluation happens offline, using test " +
        "datasets before you deploy, and online, by watching how the agent behaves with real users. The video " +
        "describes common mistakes, such as an agent that performs tasks inconsistently or gets stuck in loops, and " +
        "how clearer instructions or splitting work across agents can help. Finally, it shares ways to manage costs: " +
        "use smaller models for simple tasks, route requests to the right model, and cache frequent responses.",
      fallbackQuiz: [
        q(
          "In agent observability, what is a trace?",
          [
            "A full agent task from start to finish",
            "A single database row",
            "The model's training data",
            "A user's password",
          ],
          0,
          "A trace captures the whole task and is made up of spans.",
        ),
        q(
          "What is a span?",
          [
            "The total monthly bill",
            "An individual step inside a trace, such as a model or tool call",
            "The width of the user interface",
            "A type of vector database",
          ],
          1,
          "Spans are the individual steps that make up a trace.",
        ),
        q(
          "Which metric is commonly monitored for agents in production?",
          ["Screen brightness", "Keyboard layout", "Latency and cost", "Font size"],
          2,
          "Latency, cost, errors, feedback and accuracy are typical agent metrics.",
        ),
        q(
          "What is offline evaluation?",
          [
            "Evaluating the agent only when the internet is down",
            "Letting users rate the agent live",
            "Turning the agent off",
            "Testing the agent on test datasets before deploying it",
          ],
          3,
          "Offline evaluation uses prepared datasets ahead of deployment.",
        ),
        q(
          "What does online evaluation look at?",
          [
            "How the agent behaves with real users in production",
            "Only the agent's source code",
            "The model's parameter count",
            "Nothing, it is optional by definition",
          ],
          0,
          "Online evaluation monitors live usage and real interactions.",
        ),
        q(
          "Which is a good way to reduce the cost of running agents?",
          [
            "Always use the largest model for every request",
            "Disable logging and monitoring",
            "Use smaller models for simple tasks and cache frequent responses",
            "Send each request to the model many times",
          ],
          2,
          "Right-sizing models and caching cut costs without hurting quality for simple tasks.",
        ),
        q(
          "An agent sometimes gets stuck in a loop. Which fix fits the lesson's advice?",
          [
            "Remove all instructions",
            "Give clearer instructions or split the work across specialized agents",
            "Increase the screen resolution",
            "Delete the traces",
          ],
          1,
          "Clear termination conditions and smaller, focused agents help avoid loops.",
        ),
      ],
    },
    {
      videoId: "F5zqRV7gEag",
      title: "Context engineering for AI agents",
      durationSec: 1008,
      summary:
        "Prompts are just the start; context is everything. This lesson introduces context engineering: the " +
        "practice of identifying, collecting and serving the right information and tools to an agent at the right " +
        "time. Prompt engineering focuses on writing a good static set of instructions, while context engineering " +
        "manages everything that enters the model's limited context window over many steps: instructions, " +
        "knowledge, tool descriptions, conversation history and user preferences. You will learn common strategies, " +
        "such as letting the agent write notes to a scratchpad or memory, selecting only the most relevant " +
        "information, compressing or summarizing long histories, and isolating work across separate agents. The " +
        "video also explains how context goes wrong, for example when a hallucination is stored and reused, when " +
        "irrelevant tools confuse the model, or when conflicting information clashes, and how careful context " +
        "management makes agents more reliable.",
      fallbackQuiz: [
        q(
          "What is context engineering?",
          [
            "Designing the computer's hardware",
            "Identifying, collecting and serving the right information and tools to an agent at the right time",
            "Writing CSS styles for a chat window",
            "Training a model from scratch",
          ],
          1,
          "Context engineering is about what information the agent has at each step.",
        ),
        q(
          "How does context engineering differ from prompt engineering?",
          [
            "They are exactly the same",
            "Prompt engineering is only for images",
            "Context engineering manages the changing information in the context window over many steps, not just static instructions",
            "Context engineering never uses instructions",
          ],
          2,
          "Prompt engineering focuses on static instructions; context engineering is dynamic and ongoing.",
        ),
        q(
          "Why does context need careful management?",
          [
            "The model's context window is limited",
            "Models can read unlimited text for free",
            "Context is ignored by the model",
            "Context only matters for images",
          ],
          0,
          "A limited window means you must choose what goes in.",
        ),
        q(
          "What is the purpose of an agent scratchpad?",
          [
            "To draw pictures",
            "To store the model's weights",
            "To delete the conversation",
            "To let the agent write notes during a task without keeping everything in the prompt",
          ],
          3,
          "A scratchpad stores intermediate information outside the main context.",
        ),
        q(
          "What does compressing context mean?",
          [
            "Zipping the source code",
            "Summarizing or trimming long histories so only the essentials remain",
            "Lowering image quality",
            "Using a shorter model name",
          ],
          1,
          "Summaries keep important information while saving space.",
        ),
        q(
          "What can happen when an agent has too many irrelevant tools in its context?",
          [
            "It always becomes faster",
            "It stops using the LLM",
            "The model can get confused and choose the wrong tool",
            "Nothing, more tools are always better",
          ],
          2,
          "Irrelevant tool descriptions add noise and confuse tool selection.",
        ),
        q(
          "Why is it a problem when a hallucination gets stored in the context?",
          [
            "The wrong information keeps being reused in later steps",
            "It makes the agent run on a GPU",
            "It deletes the user's account",
            "It is not a problem at all",
          ],
          0,
          "Stored errors get referenced again and again, compounding the mistake.",
        ),
      ],
    },
    {
      videoId: "X-Dh9R3Opn8",
      title: "Using Agentic Protocols (MCP, A2A, and NLWeb)",
      durationSec: 909,
      summary:
        "This lesson introduces three agentic protocols that help agents connect to tools, to each other and to the " +
        "web. The Model Context Protocol (MCP) is an open standard for giving models context and tools in a " +
        "consistent way: MCP servers expose tools, resources and prompts, and MCP clients inside host applications " +
        "connect to them, so a tool written once can be reused by many agents. Agent to Agent (A2A) is a protocol " +
        "that lets agents built with different frameworks or by different vendors discover each other, communicate " +
        "and delegate tasks; an agent describes its capabilities in an Agent Card. NLWeb lets websites offer a " +
        "natural language interface over their content, so people and agents can ask questions about a site " +
        "directly, and each NLWeb instance also acts as an MCP server. The video explains the concepts and walks " +
        "through code.",
      fallbackQuiz: [
        q(
          "What does MCP stand for?",
          ["Multi Cloud Platform", "Model Context Protocol", "Machine Control Program", "Managed Chat Provider"],
          1,
          "MCP is the Model Context Protocol.",
        ),
        q(
          "What do MCP servers expose to clients?",
          [
            "Tools, resources and prompts",
            "Only video files",
            "Physical hardware",
            "User passwords",
          ],
          0,
          "MCP servers offer tools, resources and prompts in a standard way.",
        ),
        q(
          "What is a key benefit of MCP?",
          [
            "It makes models train faster",
            "It removes the need for any tools",
            "A tool written once as an MCP server can be reused by many agents and applications",
            "It only works with one specific model",
          ],
          2,
          "A shared standard means tools are reusable across hosts and models.",
        ),
        q(
          "What is the purpose of the Agent to Agent (A2A) protocol?",
          [
            "To compress images",
            "To replace HTTP",
            "To store memories in a database",
            "To let agents from different frameworks or vendors communicate and delegate tasks",
          ],
          3,
          "A2A enables interoperability between agents.",
        ),
        q(
          "In A2A, what does an Agent Card describe?",
          [
            "The agent's capabilities, so other agents can discover what it can do",
            "The user's credit card",
            "The agent's GPU model",
            "A playing card game",
          ],
          0,
          "The Agent Card advertises an agent's capabilities.",
        ),
        q(
          "What does NLWeb provide?",
          [
            "A new web browser",
            "A natural language interface over a website's content",
            "A programming language for websites",
            "A web hosting service",
          ],
          1,
          "NLWeb lets people and agents query a site in natural language.",
        ),
        q(
          "How does NLWeb relate to MCP?",
          [
            "NLWeb replaces MCP",
            "They cannot be used together",
            "Each NLWeb instance also acts as an MCP server",
            "MCP is a part of the HTML standard used by NLWeb",
          ],
          2,
          "NLWeb instances are MCP servers, so agents can reach them through MCP.",
        ),
      ],
    },
    {
      videoId: "iZKkMEGBCUQ",
      title: "How to build effective AI agents",
      durationSec: 355,
      summary:
        "This lesson focuses on building AI agents that are effective and trustworthy. It starts with the system " +
        "message: clear, specific instructions that define the agent's role, the tasks it handles, its tone and its " +
        "limits. Writing these instructions carefully, and improving them over time, has a large effect on how " +
        "reliably an agent behaves. The lesson then looks at safety and security risks, such as prompt injection, " +
        "where malicious input tries to override the agent's instructions, giving an agent more access to systems " +
        "than it needs, and errors that cascade from one step to the next. Mitigations include limiting each " +
        "agent's permissions, validating inputs and outputs, and monitoring behavior. Finally, it explains " +
        "human-in-the-loop design, where a person reviews or approves important actions before the agent carries " +
        "them out.",
      fallbackQuiz: [
        q(
          "What is the purpose of an agent's system message?",
          [
            "To show ads to users",
            "To define the agent's role, tasks, tone and limits with clear instructions",
            "To store the user's password",
            "To speed up the internet connection",
          ],
          1,
          "The system message sets clear instructions for how the agent should behave.",
        ),
        q(
          "Why should system instructions be clear and specific?",
          [
            "Vague instructions make the agent's behavior less reliable",
            "Models ignore instructions anyway",
            "Longer instructions are always cheaper",
            "To make the agent refuse every request",
          ],
          0,
          "Clear instructions lead to more consistent, predictable behavior.",
        ),
        q(
          "What is prompt injection?",
          [
            "A way to speed up prompts",
            "Adding images to a prompt",
            "Malicious input that tries to override the agent's instructions",
            "A method for training models",
          ],
          2,
          "Prompt injection attempts to hijack the agent through crafted input.",
        ),
        q(
          "Which practice reduces security risk for agents?",
          [
            "Giving the agent admin access to every system",
            "Disabling all monitoring",
            "Trusting every input without checks",
            "Limiting each agent's permissions to what it needs",
          ],
          3,
          "Least privilege limits the damage if an agent is misled.",
        ),
        q(
          "What does human-in-the-loop mean?",
          [
            "A person reviews or approves important actions before the agent carries them out",
            "The agent replaces all human workers",
            "Humans must type every response manually",
            "The agent runs in an infinite loop",
          ],
          0,
          "Humans stay in control of high-impact decisions.",
        ),
        q(
          "What are cascading errors in an agent system?",
          [
            "Errors in the CSS of the user interface",
            "A mistake in one step that spreads into later steps",
            "Errors that fix themselves",
            "Typos in documentation",
          ],
          1,
          "One wrong step can feed bad data into everything that follows.",
        ),
        q(
          "Which is a good mitigation against harmful agent outputs?",
          [
            "Never logging anything",
            "Removing the system message",
            "Validating inputs and outputs and monitoring behavior",
            "Letting the agent act without any review",
          ],
          2,
          "Validation and monitoring catch problems before they cause harm.",
        ),
      ],
    },
    {
      videoId: "V6HpE9hZEx0",
      title: "How to use a multi-AI agent system",
      durationSec: 424,
      summary:
        "This lesson explains the multi-agent design pattern, where several AI agents work together to reach a " +
        "common goal. Instead of one agent doing everything, each agent can specialize in a task, such as booking " +
        "flights, booking hotels or checking a budget, and the agents coordinate their work. You will learn when to " +
        "use multiple agents rather than one: large workloads that can be split up, complex tasks with distinct " +
        "subtasks, and problems that need diverse expertise. Benefits include specialization, easier scaling and " +
        "fault tolerance, because one agent failing does not stop the whole system. The video also covers the " +
        "controls developers have: how agents communicate, how their work is coordinated or orchestrated, common " +
        "patterns such as group chat and hand-off, and the importance of visibility through logging and monitoring " +
        "so you can understand and debug agent interactions.",
      fallbackQuiz: [
        q(
          "What is the multi-agent design pattern?",
          [
            "Running one agent on many computers",
            "Several agents working together, often specialized, toward a common goal",
            "Using many prompts in one message",
            "An agent with no tools",
          ],
          1,
          "Multiple specialized agents collaborate on a shared goal.",
        ),
        q(
          "When is a multi-agent system a good choice?",
          [
            "For complex tasks with distinct subtasks that need different expertise",
            "For printing a single sentence",
            "When you have no tasks to do",
            "Only when the internet is offline",
          ],
          0,
          "Distinct subtasks and diverse expertise are reasons to split work across agents.",
        ),
        q(
          "Which is a benefit of using multiple specialized agents?",
          [
            "It always uses fewer model calls",
            "It removes the need for coordination",
            "Fault tolerance: one agent failing need not stop the whole system",
            "It makes logging unnecessary",
          ],
          2,
          "Distributing work makes the system more resilient.",
        ),
        q(
          "In a travel example, what might specialized agents do?",
          [
            "All agents book the same flight repeatedly",
            "One agent designs the logo",
            "Agents compete to delete bookings",
            "One books flights, another books hotels, another checks the budget",
          ],
          3,
          "Each agent focuses on one part of the overall task.",
        ),
        q(
          "What is the hand-off pattern?",
          [
            "An agent passes the task to another agent better suited for the next step",
            "The user hands their device to someone else",
            "The agent stops working permanently",
            "All agents answer at the same time",
          ],
          0,
          "In hand-off, control moves between agents as the task progresses.",
        ),
        q(
          "Why is visibility into agent interactions important?",
          [
            "It makes the agents faster",
            "Logging and monitoring help you understand and debug how agents collaborate",
            "It hides errors from developers",
            "It is required to train the LLM",
          ],
          1,
          "Without visibility, multi-agent behavior is hard to debug.",
        ),
        q(
          "What does orchestration refer to in a multi-agent system?",
          [
            "Playing background music",
            "Encrypting the database",
            "Coordinating which agent does what and in what order",
            "Choosing the color theme",
          ],
          2,
          "Orchestration manages how agents' work is coordinated.",
        ),
      ],
    },
    {
      videoId: "kPfJ2BrBCMY",
      title: "What Is the AI Agent Planning Design Pattern?",
      durationSec: 329,
      summary:
        "This lesson covers the planning design pattern, which helps an agent complete tasks that are too big to " +
        "solve in a single step. The agent first defines the overall goal clearly, then breaks it into smaller, " +
        "manageable subtasks, a process called task decomposition. For example, planning a trip can be split into " +
        "booking flights, booking a hotel and arranging activities. A planner agent can produce the plan as " +
        "structured output, such as JSON, which makes it easy for code or other specialized agents to execute each " +
        "subtask. The video also explains iterative planning: after steps are carried out, the agent checks the " +
        "results and user feedback and adjusts or re-plans when something changes or fails, instead of blindly " +
        "following the first plan.",
      fallbackQuiz: [
        q(
          "What problem does the planning design pattern address?",
          [
            "Tasks too complex to solve in a single step",
            "Slow internet connections",
            "Choosing a font",
            "Storing passwords securely",
          ],
          0,
          "Planning helps with complex, multi-step tasks.",
        ),
        q(
          "What is task decomposition?",
          [
            "Deleting old tasks",
            "Breaking a large goal into smaller, manageable subtasks",
            "Merging all tasks into one prompt",
            "Translating tasks into another language",
          ],
          1,
          "Decomposition splits a big goal into steps.",
        ),
        q(
          "What should an agent do first when planning?",
          [
            "Call every tool it has",
            "Ask the user to write the plan",
            "Define the overall goal clearly",
            "Pick a random subtask",
          ],
          2,
          "A clear goal is the basis for a good plan.",
        ),
        q(
          "Why produce the plan as structured output such as JSON?",
          [
            "It makes the plan longer",
            "It hides the plan from developers",
            "JSON is required by all LLMs",
            "It is easy for code or other agents to read and execute each subtask",
          ],
          3,
          "Structured plans can be processed reliably by programs and agents.",
        ),
        q(
          "In a trip-planning example, which is a sensible subtask?",
          ["Booking a hotel", "Training a new model", "Formatting the hard drive", "Changing the API key"],
          0,
          "Hotels, flights and activities are natural subtasks of a trip.",
        ),
        q(
          "What is iterative planning?",
          [
            "Following the first plan no matter what happens",
            "Reviewing results and feedback, then adjusting or re-planning when needed",
            "Planning the same task twice in a row",
            "Never executing the plan",
          ],
          1,
          "The plan adapts as results and feedback come in.",
        ),
        q(
          "How can a planner agent work with other agents?",
          [
            "It deletes them",
            "It copies their weights",
            "It assigns subtasks to specialized agents to execute",
            "It cannot interact with other agents",
          ],
          2,
          "A planner can delegate subtasks to specialized agents.",
        ),
      ],
    },
    {
      videoId: "QrYbHesIxpw",
      title: "AI Agent Memory: Building Self-Improving Agents",
      durationSec: 801,
      summary:
        "This lesson shows how memory management lets AI agents personalize their behavior and improve over time. " +
        "Without memory, an agent forgets everything between conversations. You will learn the main types of " +
        "memory: working memory for the task at hand, short-term memory that keeps context within a single " +
        "session, long-term memory that persists across sessions, persona memory for the agent's own role, " +
        "episodic memory that records past steps and outcomes of tasks, and entity memory about specific people, " +
        "places and things. The video covers methods for storing memory, such as specialized memory layers and " +
        "vector databases that support semantic search, so relevant memories can be retrieved later. A sample " +
        "combines Mem0, Semantic Kernel and Azure AI Search. It also explains self-improvement, where an agent " +
        "learns from past interactions, while handling stored user data responsibly.",
      fallbackQuiz: [
        q(
          "What happens to an agent with no memory between conversations?",
          [
            "It remembers everything forever",
            "It forgets previous interactions and starts fresh each time",
            "It becomes faster at math",
            "It automatically retrains itself",
          ],
          1,
          "Without memory, each conversation starts from zero.",
        ),
        q(
          "What is short-term memory in an agent?",
          [
            "Context kept within a single session or conversation",
            "Information stored permanently across all sessions",
            "The model's training data",
            "The computer's RAM chips",
          ],
          0,
          "Short-term memory covers the current session.",
        ),
        q(
          "What does long-term memory allow?",
          [
            "Faster typing",
            "Larger images",
            "Remembering information across many sessions",
            "Running without a model",
          ],
          2,
          "Long-term memory persists beyond a single conversation.",
        ),
        q(
          "What does episodic memory store?",
          [
            "Only the user's name",
            "TV episodes the user likes",
            "The agent's source code",
            "Past steps and outcomes of tasks the agent performed",
          ],
          3,
          "Episodic memory records sequences of past actions and their results.",
        ),
        q(
          "What does entity memory focus on?",
          [
            "Specific people, places and things mentioned in interactions",
            "Only numbers",
            "The model's temperature setting",
            "Network packets",
          ],
          0,
          "Entity memory tracks facts about specific entities.",
        ),
        q(
          "Why store memories in a vector database?",
          [
            "To make storage more expensive",
            "So relevant memories can be retrieved by semantic search",
            "Because text cannot be stored any other way",
            "To delete memories automatically",
          ],
          1,
          "Vector search finds memories by meaning, not just exact words.",
        ),
        q(
          "How does memory help an agent become self-improving?",
          [
            "It lets the agent change its own hardware",
            "It removes the need for instructions",
            "It lets the agent learn from past interactions and personalize future responses",
            "It makes the agent ignore user feedback",
          ],
          2,
          "Remembered experience and preferences improve future behavior.",
        ),
      ],
    },
    {
      videoId: "His9R6gw6Ec",
      title: "How can AI agents improve?",
      durationSec: 433,
      summary:
        "This lesson introduces metacognition, often described as \"thinking about thinking\", and how it helps AI " +
        "agents improve over time. A metacognitive agent does not just carry out a task; it also reflects on how it " +
        "is doing it. It can evaluate its own reasoning and results, notice mistakes or gaps, and adjust its " +
        "strategy, for example by trying a different tool, asking a clarifying question or re-planning. The video " +
        "uses examples such as a travel agent that learns from user feedback: if a user dislikes a recommended " +
        "hotel, the agent updates its understanding of their preferences and improves its next suggestions. You " +
        "will see how self-reflection, self-correction and feedback loops make agents more accurate and adaptable, " +
        "and why it remains important to keep these improvements transparent and under control.",
      fallbackQuiz: [
        q(
          "What is metacognition?",
          ["Thinking about thinking", "A type of GPU", "A database index", "A programming language"],
          0,
          "Metacognition means reflecting on one's own thought processes.",
        ),
        q(
          "What does a metacognitive agent do in addition to performing a task?",
          [
            "Nothing else",
            "It reflects on and evaluates its own reasoning and results",
            "It deletes its previous outputs",
            "It refuses to answer",
          ],
          1,
          "Self-evaluation is the core of metacognition.",
        ),
        q(
          "If a metacognitive agent notices its approach is failing, what can it do?",
          [
            "Keep repeating the same approach forever",
            "Shut down permanently",
            "Adjust its strategy, such as trying another tool or re-planning",
            "Hide the error from the user",
          ],
          2,
          "Adjusting strategy based on self-assessment is how agents improve.",
        ),
        q(
          "A user dislikes a hotel the travel agent recommended. What should a metacognitive agent do?",
          [
            "Recommend the same hotel again",
            "Ignore the feedback",
            "End the conversation",
            "Update its understanding of the user's preferences and improve the next suggestions",
          ],
          3,
          "Learning from feedback improves future recommendations.",
        ),
        q(
          "What is self-correction in an agent?",
          [
            "Identifying its own mistakes and fixing them",
            "Correcting the user's spelling",
            "Changing the system clock",
            "Rewriting the model's weights during the chat",
          ],
          0,
          "Self-correction means detecting and fixing its own errors.",
        ),
        q(
          "What role do feedback loops play in agent improvement?",
          [
            "They slow the agent down without benefit",
            "They let the agent use results and feedback to refine future behavior",
            "They are only used for audio",
            "They prevent the agent from learning",
          ],
          1,
          "Feedback loops turn outcomes into improvements.",
        ),
        q(
          "Why should agent self-improvement stay transparent and controlled?",
          [
            "So the agent can change without anyone noticing",
            "Because improvement is impossible",
            "So people can understand and trust how the agent's behavior changes",
            "To make the agent more expensive",
          ],
          2,
          "Transparency and control keep evolving behavior trustworthy.",
        ),
      ],
    },
    {
      videoId: "zr_DuUzFEd4",
      title: "Building Computer Use Agents (CUA)",
      durationSec: 1000,
      summary:
        "This lesson explains computer use agents (CUA): AI agents that operate a computer the way a person does. " +
        "Instead of calling an API, the agent looks at the screen, usually through screenshots, reasons about what " +
        "it sees, and then acts with mouse clicks and keyboard input. It repeats this observe, decide and act loop " +
        "until the task is done. This is useful for automating applications and websites that have no API, such as " +
        "older internal systems. The video covers the different types of computer use agents, from agents that " +
        "work only inside a web browser to agents that control a full desktop environment. It also discusses " +
        "security concerns: on-screen content can contain malicious instructions (prompt injection), so agents " +
        "should run in isolated environments such as virtual machines, have limited permissions, and ask a human " +
        "to confirm sensitive actions.",
      fallbackQuiz: [
        q(
          "What is a computer use agent (CUA)?",
          [
            "An agent that only writes documentation",
            "An AI agent that operates a computer the way a person does, using the screen, mouse and keyboard",
            "A tool for building computers",
            "A program that measures CPU temperature",
          ],
          1,
          "CUAs interact with the graphical interface like a human user.",
        ),
        q(
          "How does a computer use agent usually see what is on the screen?",
          ["Through screenshots", "By reading the CPU registers", "Through the printer", "It cannot see the screen"],
          0,
          "Screenshots let the model perceive the current interface.",
        ),
        q(
          "How does a computer use agent take actions?",
          [
            "By editing the model's weights",
            "By rebooting the computer",
            "With mouse clicks and keyboard input",
            "By sending emails to the developer",
          ],
          2,
          "It acts through the same inputs a person would use.",
        ),
        q(
          "When is a computer use agent especially useful?",
          [
            "When an application already has a perfect API",
            "When no computer is available",
            "For tasks that need no interface at all",
            "When automating applications or websites that have no API",
          ],
          3,
          "CUAs can automate software that offers no programmatic interface.",
        ),
        q(
          "What loop does a computer use agent repeat?",
          [
            "Observe the screen, decide what to do, then act",
            "Download, install, uninstall",
            "Compile, test, deploy",
            "Sleep, wake, sleep",
          ],
          0,
          "The agent cycles between perceiving, reasoning and acting until the task is done.",
        ),
        q(
          "Why is prompt injection a risk for computer use agents?",
          [
            "Screens cannot display text",
            "Content shown on screen can contain malicious instructions the agent might follow",
            "Keyboards inject random prompts",
            "It is not a risk for these agents",
          ],
          1,
          "Untrusted on-screen text can try to hijack the agent.",
        ),
        q(
          "Which is a recommended safety measure for computer use agents?",
          [
            "Give the agent full access to your personal accounts",
            "Disable all confirmations to save time",
            "Run the agent in an isolated environment, like a virtual machine, and confirm sensitive actions with a human",
            "Let the agent install any software it finds",
          ],
          2,
          "Isolation, limited permissions and human confirmation reduce risk.",
        ),
      ],
    },
  ] satisfies AiCourseTopic[],
};

const CHANNELS = [
  { name: "General", description: "General discussion about the course", position: 0 },
  { name: "Q&A", description: "Questions and answers about the lessons", position: 1 },
];

/** Insert the course with its topics and community channels. Returns the new course id. */
export function seedAiAgentsCourse(db: Db, now: Date): number {
  const ts = now.toISOString();
  const c = AI_AGENTS_COURSE;
  return tx(db, () => {
    const courseId = Number(
      db
        .prepare(
          "INSERT INTO courses (slug, title, description, level, cover_url, created_at) VALUES (?, ?, ?, ?, ?, ?)",
        )
        .run(c.slug, c.title, c.description, c.level, c.coverUrl, ts).lastInsertRowid,
    );
    const insTopic = db.prepare(
      `INSERT INTO topics (course_id, position, title, video_url, summary, duration_sec, fallback_quiz_json)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    );
    c.topics.forEach((t, i) =>
      insTopic.run(
        courseId,
        i + 1,
        t.title,
        youtubeWatchUrl(t.videoId),
        t.summary,
        t.durationSec,
        JSON.stringify(t.fallbackQuiz),
      ),
    );
    const insChannel = db.prepare(
      "INSERT INTO channels (course_id, name, description, position) VALUES (?, ?, ?, ?)",
    );
    for (const ch of CHANNELS) insChannel.run(courseId, ch.name, ch.description, ch.position);
    return courseId;
  });
}
