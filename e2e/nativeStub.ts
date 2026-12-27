import type { Page } from "@playwright/test";
import type { AiSettings, Resume } from "../src/model";

export type NativeCall = { command: string; args: Record<string, unknown> };

export type NativeStubOptions = {
  resume?: Partial<Resume>;
  settings?: Partial<AiSettings>;
  /** Milliseconds an AI command waits, by command name. Default 150. */
  delays?: Record<string, number>;
  /** AI commands that wait for `releaseHeld` instead of a delay. */
  held?: string[];
  /** Error text a command rejects with, by command name. */
  errors?: Record<string, string>;
  /** Follow-up questions a review returns. Default two. */
  questions?: string[];
  copilotAvailable?: boolean;
  /** Text returned with every result when its fact check could not run. */
  verificationWarning?: string;
};

/** Fictional resume with a measured, a goal-only and several plain highlights. */
export function fictionalResume(overrides: Partial<Resume> = {}): Resume {
  return {
    id: "resume-1",
    title: "Sam Sample",
    updatedAt: "2026-01-01T00:00:00.000Z",
    basics: {
      name: "Sam Sample",
      headline: "Senior Software Engineer",
      email: "sam@example.com",
      phone: "",
      location: "Portland, OR",
      website: "",
      github: "",
    },
    summary: "Engineer who builds internal tools for support and finance.",
    experience: [
      {
        id: "job-1",
        role: "Senior Software Engineer",
        company: "Example Freight",
        location: "",
        startDate: "2021",
        endDate: "Present",
        bullets: [
          "Rebuilt the invoice import job in Rust, cutting nightly run time from 95 minutes to 12 minutes.",
          "Building a fraud alert service targeting 3,700 escalations per month, partnering with the risk and support teams.",
          "Built a PostgreSQL audit log used by the finance team to review refunds.",
        ],
      },
      {
        id: "job-2",
        role: "Software Engineer",
        company: "Example Outfitters",
        location: "",
        startDate: "2017",
        endDate: "2021",
        bullets: [
          "Maintained Python services that matched payments to orders.",
        ],
      },
    ],
    projects: [],
    education: [],
    certifications: [],
    customSections: [],
    skills: ["Rust", "PostgreSQL", "React", "Python"],
    skillGroups: [],
    sectionOrder: [
      "summary",
      "experience",
      "projects",
      "education",
      "certifications",
      "skills",
      "custom",
    ],
    skippedKeywords: [],
    jobDescription: "",
    template: "editorial",
    accent: "teal",
    pageSize: "letter",
    density: "standard",
    textSize: "small",
    boldResults: false,
    ...overrides,
  };
}

/**
 * Stands in for the native side, so browser tests can see where AI results
 * land. Install it before `page.goto`: the app checks for Tauri as it loads.
 */
export async function installNativeStub(
  page: Page,
  options: NativeStubOptions = {},
): Promise<void> {
  await page.addInitScript(
    ({
      resume,
      settings,
      delays,
      held,
      errors,
      questions,
      copilotAvailable,
      verificationWarning,
    }) => {
      type Args = Record<string, unknown>;
      const scope = globalThis as unknown as Record<string, unknown>;
      const calls: { command: string; args: Args }[] = [];
      const copilot = {
        available: copilotAvailable,
        version: "1.0",
        detail: "Installed.",
      };
      const providers = ["copilot", "openai", "anthropic", "gemini", "ollama"];
      const pending = new Set<(reason: string) => void>();
      const holding = new Set(held);
      const release: (() => void)[] = [];
      const report = (keys: string[]) =>
        verificationWarning
          ? { verificationWarning }
          : settings.verifierEnabled
            ? {
                verification: {
                  provider: settings.verifierProvider,
                  model: settings.verifierModel,
                  items: keys.map((key) => ({
                    key,
                    status: "supported",
                    note: "Matches the supplied facts.",
                  })),
                },
              }
            : {};
      const reword = (text: string) => `${text.replace(/\.$/, "")}, reworded.`;

      const respond: Record<string, (args: Args) => unknown> = {
        load_workspace: () => ({
          version: 2,
          activeResumeId: resume.id,
          resumes: [resume],
          careerLibrary: {
            experiences: [],
            projects: [],
            education: [],
            certifications: [],
            skillGroups: [],
          },
        }),
        copilot_status: () => copilot,
        ai_provider_status: () => ({
          settings,
          copilot,
          providers: providers.map((provider) => ({
            provider,
            configured: true,
            hasStoredKey: false,
            hasEnvKey: false,
          })),
        }),
        list_provider_models: () => ["example-model"],
        cancel_ai_request: () => {
          for (const reject of pending) reject("AI request cancelled.");
          pending.clear();
          return true;
        },
      };
      const respondWithAi: Partial<Record<string, (args: Args) => unknown>> = {
        copilot_login: () => null,
        analyze_accomplishment: (args) => {
          const target = { ...args };
          delete target.consent;
          return {
            target,
            action: { status: "clear", feedback: "Your part is specific." },
            project: { status: "clear", feedback: "The work is specific." },
            result: {
              status: "partial",
              feedback:
                "3,700 escalations is a target, not something that has happened yet.",
            },
            rewrite: "Build a fraud alert service with risk and support teams.",
            questions,
            ...report(["rewrite"]),
          };
        },
        refine_accomplishment: (args) => ({
          target: args.target,
          answers: args.answers,
          rewrite:
            "Built a fraud alert service with the risk and support teams, cutting time to alert from 40 minutes to 6 minutes.",
          ...report(["rewrite"]),
        }),
        generate_resume: () => ({
          summary: "Engineer who builds fraud and payment tools.",
          experience: resume.experience.map(({ id, bullets }) => ({
            id,
            bullets: bullets.map(reword),
          })),
          projects: resume.projects.map(({ id, bullets }) => ({
            id,
            bullets: bullets.map(reword),
          })),
          notes: [],
          ...report([
            "summary",
            ...resume.experience.flatMap(({ id, bullets }) =>
              bullets.map((_, index) => `experience:${id}:${index}`),
            ),
            ...resume.projects.flatMap(({ id, bullets }) =>
              bullets.map((_, index) => `project:${id}:${index}`),
            ),
          ]),
        }),
        generate_summary_options: () => ({
          options: [
            { label: "Builder", summary: "Builds internal tools." },
            { label: "Partner", summary: "Partners with finance teams." },
            { label: "Reliability", summary: "Keeps payment jobs reliable." },
          ],
          ...report(["option:0", "option:1", "option:2"]),
        }),
        tailor_experience_role: (args) => {
          const entry = [...resume.experience, ...resume.projects].find(
            ({ id }) => id === args.entryId,
          );
          const bullets = (entry?.bullets ?? []).map(reword);
          return {
            entryId: args.entryId,
            bullets,
            notes: [],
            ...report(bullets.map((_, index) => `bullet:${index}`)),
          };
        },
        suggest_bullet_cuts: () => ({
          cuts: [
            {
              section: "experience",
              entryId: resume.experience[0].id,
              bulletIndex: 2,
              reason: "It does not say what changed.",
            },
          ],
        }),
      };

      scope.isTauri = true;
      scope.__nativeCalls = calls;
      scope.__releaseHeld = () => {
        holding.clear();
        for (const answer of release.splice(0)) answer();
      };
      scope.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
      scope.__TAURI_INTERNALS__ = {
        metadata: {
          currentWindow: { label: "main" },
          currentWebview: { label: "main" },
        },
        transformCallback: () => 1,
        unregisterCallback() {},
        invoke: async (command: string, args: Args = {}) => {
          calls.push({ command, args: structuredClone(args) });
          const ai = respondWithAi[command];
          if (ai) {
            await new Promise<void>((resolve, reject) => {
              pending.add(reject);
              const answer = () => {
                pending.delete(reject);
                resolve();
              };
              if (holding.has(command)) release.push(answer);
              else setTimeout(answer, delays[command] ?? 150);
            });
          }
          if (errors[command]) throw errors[command];
          return (ai ?? respond[command])?.(args) ?? null;
        },
      };
    },
    {
      resume: fictionalResume(options.resume),
      settings: {
        primaryProvider: "copilot",
        primaryModel: "example-model",
        ollamaBaseUrl: "http://127.0.0.1:11434/v1",
        verifierEnabled: true,
        verifierProvider: "copilot",
        verifierModel: "example-model",
        ...options.settings,
      } satisfies AiSettings,
      delays: options.delays ?? {},
      held: options.held ?? [],
      errors: options.errors ?? {},
      questions: options.questions ?? [
        "What has changed so far, such as escalations handled or time to alert?",
        "What was your part in the design?",
      ],
      copilotAvailable: options.copilotAvailable ?? true,
      verificationWarning: options.verificationWarning ?? null,
    },
  );
}

/** Answers every request waiting on `held`, and stops holding later ones. */
export async function releaseHeld(page: Page): Promise<void> {
  await page.evaluate(() =>
    (globalThis as unknown as { __releaseHeld: () => void }).__releaseHeld(),
  );
}

/** Requests the app has sent to an AI, in order. */
export async function aiCalls(page: Page): Promise<NativeCall[]> {
  return page.evaluate(() =>
    (
      globalThis as unknown as {
        __nativeCalls: { command: string; args: Record<string, unknown> }[];
      }
    ).__nativeCalls.filter(({ command }) =>
      /^(?:analyze_|refine_|generate_|tailor_|suggest_|structure_|infer_)/.test(
        command,
      ),
    ),
  );
}
