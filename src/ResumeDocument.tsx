import {
  Document,
  Font,
  Link,
  Page,
  StyleSheet,
  Text,
  View,
  pdf,
} from "@react-pdf/renderer";
import {
  accents,
  formatEducationDegree,
  formatYearMonth,
  normalizeExternalUrl,
  type Density,
  type Resume,
  type SectionKey,
} from "./model";
import sansRegular from "./assets/fonts/NotoSans-Regular.ttf";
import sansBold from "./assets/fonts/NotoSans-Bold.ttf";
import serifRegular from "./assets/fonts/NotoSerif-Regular.ttf";
import serifBold from "./assets/fonts/NotoSerif-Bold.ttf";

Font.register({
  family: "Noto Sans",
  fonts: [
    { src: sansRegular, fontWeight: 400 },
    { src: sansBold, fontWeight: 700 },
  ],
});
Font.register({
  family: "Noto Serif",
  fonts: [
    { src: serifRegular, fontWeight: 400 },
    { src: serifBold, fontWeight: 700 },
  ],
});
Font.registerHyphenationCallback((word) => [word]);

function getDensityMetrics(density: Density) {
  if (density === "compact") {
    return {
      padding: 30,
      paddingBottom: 34,
      fontSize: 8,
      lineHeight: 1.33,
      nameSize: 19.5,
      headlineSize: 9.5,
      smallSize: 7,
      sectionTop: 9,
      sectionBottom: 3.5,
      entryBottom: 4,
    };
  }
  if (density === "spacious") {
    return {
      padding: 46,
      paddingBottom: 50,
      fontSize: 9,
      lineHeight: 1.5,
      nameSize: 23,
      headlineSize: 11,
      smallSize: 8,
      sectionTop: 16,
      sectionBottom: 6,
      entryBottom: 8,
    };
  }
  return {
    padding: 40,
    paddingBottom: 44,
    fontSize: 8.5,
    lineHeight: 1.42,
    nameSize: 22,
    headlineSize: 10.5,
    smallSize: 7.5,
    sectionTop: 13,
    sectionBottom: 5,
    entryBottom: 6,
  };
}

const styles = StyleSheet.create({
  header: { borderBottomWidth: 1.2, paddingBottom: 10, marginBottom: 2 },
  name: { fontWeight: 700, lineHeight: 1.2 },
  headline: { marginTop: 4, color: "#3e4943" },
  contact: { marginTop: 3, color: "#57605e" },
  inlineLink: { color: "#57605e", textDecoration: "underline" },
  sectionTitle: {
    fontWeight: 700,
    letterSpacing: 0.8,
    borderBottomWidth: 0.75,
    borderBottomColor: "#d3dbd8",
    paddingBottom: 2.5,
  },
  entryHeading: {
    flexDirection: "row",
    justifyContent: "space-between",
    gap: 10,
    alignItems: "baseline",
  },
  role: { fontWeight: 700, flexShrink: 1 },
  dates: { color: "#57605e", maxWidth: "40%" },
  company: { color: "#57605e", marginBottom: 2 },
  bullet: { flexDirection: "row", marginBottom: 1 },
  bulletMark: { width: 9 },
  bulletText: { flex: 1 },
  skillRow: { marginBottom: 2 },
  skillCategory: { fontWeight: 700 },
});

export function ResumeDocument({ resume }: { resume: Resume }) {
  const accent = accents[resume.accent];
  const titleFamily =
    resume.template === "editorial" ? "Noto Serif" : "Noto Sans";
  const metrics = getDensityMetrics(resume.density);
  const pdfSize = resume.pageSize === "letter" ? "LETTER" : "A4";

  const sectionHeadingStyle = [
    styles.sectionTitle,
    {
      color: accent,
      fontSize: metrics.fontSize,
      marginTop: metrics.sectionTop,
      marginBottom: metrics.sectionBottom,
    },
  ];

  const renderInlineMetadata = (
    items: { text: string; link?: boolean }[],
    separator: string,
  ) => {
    const visible = items
      .map((item) => ({ text: item.text.trim(), link: item.link }))
      .filter((item) => item.text.length > 0);
    return visible.map((item, index) => {
      const href = item.link ? normalizeExternalUrl(item.text) : null;
      return (
        <Text key={`${index}-${item.text}`}>
          {index > 0 ? separator : ""}
          {href ? (
            <Link src={href} style={styles.inlineLink}>
              {item.text}
            </Link>
          ) : (
            item.text
          )}
        </Text>
      );
    });
  };

  const renderSection = (key: SectionKey) => {
    switch (key) {
      case "summary":
        if (!resume.summary.trim()) return null;
        return (
          <View key="summary">
            <Text style={sectionHeadingStyle} minPresenceAhead={30}>
              SUMMARY
            </Text>
            <Text orphans={2} widows={2}>
              {resume.summary}
            </Text>
          </View>
        );

      case "experience":
        if (!resume.experience.length) return null;
        return (
          <View key="experience">
            <Text style={sectionHeadingStyle} minPresenceAhead={70}>
              EXPERIENCE
            </Text>
            {resume.experience.map((entry) => {
              const visibleBullets = entry.bullets.filter((text) =>
                text.trim(),
              );
              // Keep heading + company + entire entry together for roles with up to 5 bullets
              // so medium roles don't split awkwardly (e.g. 3+2) across a page break; for longer
              // roles (6+ bullets), keep heading + company + first 2 bullets together.
              const leadCount =
                visibleBullets.length <= 5 ? visibleBullets.length : 2;
              const leadBullets = visibleBullets.slice(0, leadCount);
              const trailingBullets = visibleBullets.slice(leadCount);
              return (
                <View
                  key={entry.id}
                  style={{ marginBottom: metrics.entryBottom }}
                >
                  <View wrap={false}>
                    <View style={styles.entryHeading}>
                      <Text style={styles.role}>{entry.role}</Text>
                      <Text
                        style={[styles.dates, { fontSize: metrics.smallSize }]}
                      >
                        {[entry.startDate, entry.endDate]
                          .filter(Boolean)
                          .map(formatYearMonth)
                          .join(" – ")}
                      </Text>
                    </View>
                    <Text style={styles.company}>
                      {[entry.company, entry.location]
                        .filter(Boolean)
                        .join(" · ")}
                    </Text>
                    {leadBullets.map((text, index) => (
                      <View key={index} style={styles.bullet}>
                        <Text style={styles.bulletMark}>•</Text>
                        <Text style={styles.bulletText} orphans={2} widows={2}>
                          {text}
                        </Text>
                      </View>
                    ))}
                  </View>
                  {trailingBullets.map((text, index) => (
                    <View key={index + leadCount} style={styles.bullet}>
                      <Text style={styles.bulletMark}>•</Text>
                      <Text style={styles.bulletText} orphans={2} widows={2}>
                        {text}
                      </Text>
                    </View>
                  ))}
                </View>
              );
            })}
          </View>
        );

      case "projects":
        if (!resume.projects.length) return null;
        return (
          <View key="projects">
            <Text style={sectionHeadingStyle} minPresenceAhead={60}>
              PROJECTS
            </Text>
            {resume.projects.map((project) => {
              const visibleBullets = project.bullets.filter((text) =>
                text.trim(),
              );
              const leadCount =
                visibleBullets.length <= 5 ? visibleBullets.length : 2;
              const leadBullets = visibleBullets.slice(0, leadCount);
              const trailingBullets = visibleBullets.slice(leadCount);
              return (
                <View
                  key={project.id}
                  style={{ marginBottom: metrics.entryBottom }}
                >
                  <View wrap={false}>
                    <View style={styles.entryHeading}>
                      <Text style={styles.role}>{project.name}</Text>
                      <Text
                        style={[styles.dates, { fontSize: metrics.smallSize }]}
                      >
                        {[project.startDate, project.endDate]
                          .filter(Boolean)
                          .map(formatYearMonth)
                          .join(" – ")}
                      </Text>
                    </View>
                    {(project.subtitle.trim() || project.url.trim()) && (
                      <Text style={styles.company}>
                        {renderInlineMetadata(
                          [
                            { text: project.subtitle },
                            { text: project.url, link: true },
                          ],
                          " · ",
                        )}
                      </Text>
                    )}
                    {leadBullets.map((text, index) => (
                      <View key={index} style={styles.bullet}>
                        <Text style={styles.bulletMark}>•</Text>
                        <Text style={styles.bulletText} orphans={2} widows={2}>
                          {text}
                        </Text>
                      </View>
                    ))}
                  </View>
                  {trailingBullets.map((text, index) => (
                    <View key={index + leadCount} style={styles.bullet}>
                      <Text style={styles.bulletMark}>•</Text>
                      <Text style={styles.bulletText} orphans={2} widows={2}>
                        {text}
                      </Text>
                    </View>
                  ))}
                </View>
              );
            })}
          </View>
        );

      case "education":
        if (!resume.education.length) return null;
        return (
          <View key="education">
            <Text style={sectionHeadingStyle} minPresenceAhead={45}>
              EDUCATION
            </Text>
            {resume.education.map((entry) => (
              <View
                key={entry.id}
                style={{ marginBottom: metrics.entryBottom }}
                wrap={false}
              >
                <View style={styles.entryHeading}>
                  <Text style={styles.role}>{entry.school}</Text>
                  <Text style={[styles.dates, { fontSize: metrics.smallSize }]}>
                    {entry.graduation}
                  </Text>
                </View>
                {(formatEducationDegree(entry) || entry.location.trim()) && (
                  <Text>
                    {[formatEducationDegree(entry), entry.location.trim()]
                      .filter(Boolean)
                      .join(" · ")}
                  </Text>
                )}
              </View>
            ))}
          </View>
        );

      case "certifications":
        if (!resume.certifications.length) return null;
        return (
          <View key="certifications">
            <Text style={sectionHeadingStyle} minPresenceAhead={40}>
              CERTIFICATIONS
            </Text>
            {resume.certifications.map((cert) => (
              <View
                key={cert.id}
                style={{ marginBottom: metrics.entryBottom - 2 }}
                wrap={false}
              >
                <View style={styles.entryHeading}>
                  <Text style={styles.role}>{cert.name}</Text>
                  <Text style={[styles.dates, { fontSize: metrics.smallSize }]}>
                    {cert.date}
                  </Text>
                </View>
                {(cert.issuer.trim() || cert.url.trim()) && (
                  <Text style={styles.company}>
                    {renderInlineMetadata(
                      [{ text: cert.issuer }, { text: cert.url, link: true }],
                      " · ",
                    )}
                  </Text>
                )}
              </View>
            ))}
          </View>
        );

      case "skills": {
        const groups = resume.skillGroups.filter(
          (g) => g.category.trim() || g.items.some((i) => i.trim()),
        );
        const flat = resume.skills.filter((s) => s.trim());
        if (!groups.length && !flat.length) return null;
        return (
          <View key="skills">
            <Text style={sectionHeadingStyle} minPresenceAhead={30}>
              SKILLS
            </Text>
            {groups.length > 0 ? (
              groups.map((group) => (
                <Text key={group.id} style={styles.skillRow}>
                  {group.category.trim() ? (
                    <Text style={styles.skillCategory}>
                      {group.category.trim()}:{" "}
                    </Text>
                  ) : null}
                  {group.items.filter((i) => i.trim()).join(", ")}
                </Text>
              ))
            ) : (
              <Text style={styles.skillRow}>{flat.join(", ")}</Text>
            )}
          </View>
        );
      }

      case "custom":
        if (!resume.customSections.length) return null;
        return (
          <View key="custom">
            {resume.customSections.map((section) => {
              if (!section.title.trim() && !section.entries.length) return null;
              return (
                <View key={section.id}>
                  <Text style={sectionHeadingStyle} minPresenceAhead={45}>
                    {(section.title.trim() || "Additional").toUpperCase()}
                  </Text>
                  {section.entries.map((entry) => (
                    <View
                      key={entry.id}
                      style={{ marginBottom: metrics.entryBottom }}
                    >
                      <View style={styles.entryHeading} minPresenceAhead={30}>
                        <Text style={styles.role}>{entry.heading}</Text>
                        <Text
                          style={[
                            styles.dates,
                            { fontSize: metrics.smallSize },
                          ]}
                        >
                          {entry.date}
                        </Text>
                      </View>
                      {entry.subheading.trim() && (
                        <Text style={styles.company}>{entry.subheading}</Text>
                      )}
                      {entry.bullets
                        .filter((text) => text.trim())
                        .map((text, index) => (
                          <View key={index} style={styles.bullet}>
                            <Text style={styles.bulletMark}>•</Text>
                            <Text
                              style={styles.bulletText}
                              orphans={2}
                              widows={2}
                            >
                              {text}
                            </Text>
                          </View>
                        ))}
                    </View>
                  ))}
                </View>
              );
            })}
          </View>
        );
    }
  };

  return (
    <Document
      title={resume.title}
      author={resume.basics.name}
      creator="ResumeSmith"
    >
      <Page
        size={pdfSize}
        style={{
          padding: metrics.padding,
          paddingBottom: metrics.paddingBottom,
          fontFamily: "Noto Sans",
          fontSize: metrics.fontSize,
          lineHeight: metrics.lineHeight,
          color: "#303c39",
        }}
        wrap
      >
        <View style={[styles.header, { borderBottomColor: accent }]}>
          <Text
            style={[
              styles.name,
              {
                color: accent,
                fontFamily: titleFamily,
                fontSize: metrics.nameSize,
              },
            ]}
          >
            {resume.basics.name}
          </Text>
          <Text style={[styles.contact, { fontSize: metrics.smallSize }]}>
            {renderInlineMetadata(
              [
                { text: resume.basics.email },
                { text: resume.basics.phone },
                { text: resume.basics.location },
                { text: resume.basics.website, link: true },
                { text: resume.basics.github, link: true },
              ],
              " | ",
            )}
          </Text>
          {resume.basics.headline && (
            <Text style={[styles.headline, { fontSize: metrics.headlineSize }]}>
              {resume.basics.headline}
            </Text>
          )}
        </View>
        {resume.sectionOrder.map((key) => renderSection(key))}
      </Page>
    </Document>
  );
}

export async function createPdf(resume: Resume): Promise<Blob> {
  return pdf(<ResumeDocument resume={resume} />).toBlob();
}
