const MAX_ANSWER_LENGTH = 2_000;

export type AprAgentPromptInput = {
  role: string;
  bullet: string;
  focusKeyword?: string;
  questions: string[];
};

export type ParsedAprAnswers = {
  answers: Array<{ index: number; value: string }>;
};

export function buildAprAgentPrompt({
  role,
  bullet,
  focusKeyword,
  questions,
}: AprAgentPromptInput): string {
  const roleLabel = role.trim() || "Untitled role";
  const lines: string[] = [
    "Help me answer follow-up questions to strengthen a resume accomplishment using verifiable facts from my work repos, PRs, docs, tickets, or notes.",
    "",
    "Rules:",
    "- Use only facts you can verify from my sources. Never invent metrics, dates, or outcomes.",
    "- Omit confidential client names, secrets, or proprietary internal identifiers.",
    "- Keep each answer concise (1-3 sentences). If a question cannot be verified, leave it blank.",
    `- Reply using the exact labels ${questions.map((_, i) => `A${i + 1}:`).join(", ")} (one per question).`,
    "",
    `Role: ${roleLabel}`,
    `Original bullet: ${bullet.trim()}`,
  ];

  if (focusKeyword?.trim()) {
    lines.push(`Target skill focus: ${focusKeyword.trim()}`);
  }

  lines.push("", "Questions:");
  questions.forEach((question, index) => {
    lines.push(`Q${index + 1}: ${question.trim()}`);
  });

  lines.push("", "Reply format:");
  questions.forEach((_, index) => {
    lines.push(`A${index + 1}: <verifiable answer>`);
  });

  return lines.join("\n");
}

function clampAnswer(value: string): string {
  return value.trim().slice(0, MAX_ANSWER_LENGTH);
}

function parseJsonAnswers(
  raw: string,
  questionCount: number,
): Array<{ index: number; value: string }> | null {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  if (!candidate.startsWith("[") && !candidate.startsWith("{")) {
    return null;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(candidate);
  } catch {
    return null;
  }

  const results: Array<{ index: number; value: string }> = [];

  if (Array.isArray(parsed)) {
    parsed.forEach((item, index) => {
      if (index < questionCount && typeof item === "string") {
        const value = clampAnswer(item);
        if (value) results.push({ index, value });
      }
    });
    return results;
  }

  if (parsed && typeof parsed === "object") {
    const record = parsed as Record<string, unknown>;
    if (Array.isArray(record.answers)) {
      record.answers.forEach((item, index) => {
        if (index < questionCount && typeof item === "string") {
          const value = clampAnswer(item);
          if (value) results.push({ index, value });
        }
      });
      return results;
    }

    for (const [key, item] of Object.entries(record)) {
      if (typeof item !== "string") continue;
      const keyMatch = key.trim().match(/^(?:a|answer|q)?\s*(\d+)$/i);
      if (!keyMatch) continue;
      const index = Number.parseInt(keyMatch[1], 10) - 1;
      if (index >= 0 && index < questionCount) {
        const value = clampAnswer(item);
        if (value) results.push({ index, value });
      }
    }
    results.sort((a, b) => a.index - b.index);
    return results;
  }

  return null;
}

function parseMarkedSections(
  raw: string,
  questionCount: number,
  markerRegex: RegExp,
): Array<{ index: number; value: string }> {
  const lines = raw.replace(/\r\n?/g, "\n").split("\n");
  const buckets = new Map<number, string[]>();
  let currentIndex: number | null = null;

  for (const line of lines) {
    const match = line.match(markerRegex);
    if (match) {
      const idx = Number.parseInt(match[1], 10) - 1;
      if (idx >= 0 && idx < questionCount) {
        currentIndex = idx;
        const remainder = (match[2] ?? "").trim();
        buckets.set(idx, remainder ? [remainder] : []);
      } else {
        currentIndex = null;
      }
      continue;
    }

    if (currentIndex !== null) {
      buckets.get(currentIndex)?.push(line);
    }
  }

  const results: Array<{ index: number; value: string }> = [];
  for (const [index, parts] of buckets.entries()) {
    const value = clampAnswer(parts.join("\n"));
    if (value) results.push({ index, value });
  }
  results.sort((a, b) => a.index - b.index);
  return results;
}

export function parseAprAgentAnswers(
  raw: string,
  questionCount: number,
): ParsedAprAnswers {
  if (questionCount <= 0 || !raw.trim()) {
    return { answers: [] };
  }

  const fromJson = parseJsonAnswers(raw, questionCount);
  if (fromJson && fromJson.length > 0) {
    return { answers: fromJson };
  }

  // Prefer explicit A1 / Answer 1 labels so numbered sub-lists inside answers stay intact.
  const explicitLabelRegex =
    /^\s*(?:[-*]\s*)?(?:#{1,6}\s*)?(?:\*\*|__)?(?:A|Answer)\s*(\d+)(?:\*\*|__)?\s*[:.)\-–—]\s*(?:\*\*|__)?(.*)$/i;
  const fromExplicit = parseMarkedSections(
    raw,
    questionCount,
    explicitLabelRegex,
  );
  if (fromExplicit.length > 0) {
    return { answers: fromExplicit };
  }

  // Fallback to numbered list items: "1. ..." or "1) ..." or "1: ..."
  const numberedRegex =
    /^\s*(?:\*\*|__)?(\d+)(?:\*\*|__)?\s*[.):\-–—]\s*(?:\*\*|__)?(.*)$/;
  const fromNumbered = parseMarkedSections(raw, questionCount, numberedRegex);
  if (fromNumbered.length > 0) {
    return { answers: fromNumbered };
  }

  // Single-question convenience: accept plain text directly.
  if (questionCount === 1) {
    const value = clampAnswer(raw);
    if (value) return { answers: [{ index: 0, value }] };
  }

  return { answers: [] };
}
