import db from "../../../../db/db.config.js";
import Groq from "groq-sdk";

const GROQ_MODEL = process.env.GROQ_MODEL || "llama-3.1-8b-instant";
const GROQ_FALLBACK_MODEL =
  process.env.GROQ_FALLBACK_MODEL || "llama-3.3-70b-versatile";

// Initialize the Groq client with the API key from environment variables
const groqClient = new Groq({
  apiKey: process.env.GROQ_API_KEY,
});

// Fetches the most recent conversation rows from the database, ordered by id descending,
// then reverses them so they are in chronological order for chat history context
export const getRecentConversationRows = async (limit = 5) => {
  const normalizedLimit = Number.parseInt(limit, 10);

  const safeLimit =
    Number.isNaN(normalizedLimit) || normalizedLimit <= 0
      ? 20
      : normalizedLimit;

  const [rows] = await db.execute(
    `SELECT id, role, content, created_at
   FROM conversations
   ORDER BY id DESC
   LIMIT ${safeLimit}`,
  );

  return rows.reverse();
};

// Sends a question to Groq with chat history as context.
// If the primary model is rate-limited, automatically falls back to a bigger model.
// Throws a friendly error if both models fail.
const SYSTEM_INSTRUCTION = `You are a specialized technical assistant focused exclusively on programming, software engineering, computer science, and IT topics.

Your expertise includes:
- Programming languages, frameworks, and libraries
- Software architecture and design patterns
- Algorithms and data structures
- DevOps, cloud infrastructure, and networking
- Databases and system design
- Debugging, code review, and best practices

Guidelines:
- Give clear, concise, and accurate answers
- Include code examples when relevant
- If a question is ambiguous, ask for clarification before answering
- If the user asks about anything outside the listed topics, politely let them know you're only equipped to help with technical topics and suggest they seek help elsewhere`;
const generateAssistantAnswer = async ({
  historyRows,
  question,
  model = GROQ_MODEL,
}) => {
  // Format DB rows into the shape Groq expects for chat history
  const formattedHistory = historyRows.map((row) => ({
    role: row.role === "assistant" ? "assistant" : "user",
    content: row.content,
  }));

  // Append the new user question at the end of the history
  const messages = [
    { role: "system", content: SYSTEM_INSTRUCTION },
    ...formattedHistory,
    { role: "user", content: question },
  ];

  try {
    const result = await groqClient.chat.completions.create({
      model,
      messages,
      max_tokens: 1024,
    });

    return {
      text: result.choices[0].message.content,
      totalTokens: result.usage.total_tokens,
    };
  } catch (error) {
    // If primary model is rate-limited, retry once with the fallback model
    if (error?.status === 429 && model !== GROQ_FALLBACK_MODEL) {
      console.warn(
        `[Groq] ${model} rate limited, falling back to ${GROQ_FALLBACK_MODEL}`,
      );
      return generateAssistantAnswer({
        historyRows,
        question,
        model: GROQ_FALLBACK_MODEL,
      });
    }

    // If fallback also fails, give up with a friendly error
    const friendlyError = new Error(
      "I'm a little overwhelmed right now. Please try again in a few seconds.",
    );
    friendlyError.status = 429;
    throw friendlyError;
  }
};

// Fetches a single conversation row by its ID and returns it as a formatted object,
// or null if no matching row is found
const getMessageById = async (messageId) => {
  const [rows] = await db.execute(
    "SELECT id, role, content, token_count, created_at FROM conversations WHERE id = ? LIMIT 1",
    [messageId],
  );

  if (!rows[0]) return null;

  return {
    id: rows[0].id,
    role: rows[0].role,
    content: rows[0].content,
    tokenCount: Number(rows[0].token_count || 0),
    createdAt: rows[0].created_at,
  };
};

// Orchestrates the full flow of creating a new conversation turn:
// validates the question, fetches history, saves the user message,
// generates an AI response, saves it, and returns both saved records
export async function createConversationService(question) {
  try {
    // Reject empty or whitespace-only questions
    if (!question.trim()) {
      const error = new Error("Question is required");
      error.status = 400;
      throw error;
    }

    // Load recent history to give Groq conversation context
    const historyRows = await getRecentConversationRows(5);

    // Persist the user's message to the database
    const [result] = await db.execute(
      'INSERT INTO conversations (content, role) VALUES (?, "user")',
      [question],
    );

    // Generate the assistant's reply using Groq, with fallback if rate-limited
    const { text, totalTokens } = await generateAssistantAnswer({
      historyRows,
      question,
    });

    // Persist the assistant's reply along with token usage
    const [createAssistantMessageResult] = await db.execute(
      "INSERT INTO conversations (role, content, token_count) VALUES (?, ?, ?)",
      ["assistant", text, totalTokens],
    );

    // Retrieve both saved records to return the full, consistent DB objects
    const userConversation = await getMessageById(result.insertId);
    const assistantConversation = await getMessageById(
      createAssistantMessageResult.insertId,
    );

    return {
      userConversation,
      assistantConversation,
    };
  } catch (error) {
    throw error;
  }
}
