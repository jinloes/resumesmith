import { describe, expect, it } from "vitest";
import { createDocxBytes } from "./docxExport";
import { splitKeyResults } from "./measuredResults";
import { exampleResume } from "./model";
import { extractDocxLines } from "./resumeImport";

const bold = (text: string) =>
  splitKeyResults(text)
    .filter((part) => part.bold)
    .map((part) => part.text);

async function documentXml(docx: Uint8Array): Promise<string> {
  const entry = new TextDecoder("latin1")
    .decode(docx)
    .indexOf("word/document.xml");
  const header = new DataView(docx.buffer, docx.byteOffset + entry - 30);
  const start = entry + header.getUint16(26, true) + header.getUint16(28, true);
  const data = docx.slice(start, start + header.getUint32(18, true));
  const stream = new Response(data).body!.pipeThrough(
    new DecompressionStream("deflate-raw"),
  );
  return new Response(stream).text();
}

describe("key results", () => {
  it("picks out rates, money, and large counts with their units", () => {
    for (const [text, expected] of [
      [
        "Served 2,600+ clinics, cutting wait times 18% and saving 12,000 hours in 9 months.",
        ["2,600+", "18%", "12,000 hours"],
      ],
      ["Raised on-time deliveries from 40% to 85%.", ["40% to 85%"]],
      ["Cut search time from seconds to under 80ms.", ["80ms"]],
      ["Made imports up to 6x faster.", ["6x"]],
      ["Planned routes for ~1,500-1,800 drivers.", ["~1,500-1,800"]],
      [
        "Saved >$100k/month and protected $4 billion.",
        [">$100k", "$4 billion"],
      ],
      ["Deployed to 300M users with 99.9% uptime.", ["300M", "99.9%"]],
    ] as const) {
      expect(bold(text), text).toEqual(expected);
    }
  });

  it("leaves goals, small counts, names, and years plain", () => {
    for (const text of [
      "Automated refund requests, targeting 5,200 quarterly calls.",
      "Delivered reports in 7 weeks across 2 teams and 6+ offices.",
      "Integrated Microsoft Dynamics 365 and AWS S3 with GPT-4.",
      "Launched Route Planner v2.0 in 2019 with 24/7 support.",
      "Built observable services with clear runbooks.",
    ]) {
      expect(bold(text), text).toEqual([]);
    }
  });

  it("never changes the text", () => {
    for (const text of [
      "",
      "32%",
      "  Cut cost 32%, then 18% more.  ",
      "Aiming to save 40%, cut 5,000 hours; targeting 9,000.",
      "Grew from 10% to 20% to 30%.",
    ]) {
      const joined = splitKeyResults(text)
        .map((part) => part.text)
        .join("");
      expect(joined).toBe(text);
    }
  });

  it("bolds results in Word without changing the extracted lines", async () => {
    const resume = exampleResume();
    resume.experience[0].bullets = ["Cut resolution time 32%, in 6 months."];
    const plain = await createDocxBytes(resume);
    resume.boldResults = true;
    const emphasized = await createDocxBytes(resume);
    expect(await extractDocxLines(emphasized)).toEqual(
      await extractDocxLines(plain),
    );
    const boldRun = /<w:b\/>(?:(?!<\/w:r>).)*>32%<\/w:t>/;
    expect(await documentXml(emphasized)).toMatch(boldRun);
    expect(await documentXml(plain)).not.toMatch(boldRun);
  });
});
