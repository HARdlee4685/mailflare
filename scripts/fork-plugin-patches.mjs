#!/usr/bin/env node
// Fork-only build step: the self-hosted fork carries a few fixes in core pages that
// 0.7.x shadows with plugin-provided pages (SettingsScreen loads the plugin page and
// only falls back to the core page). Patch the downloaded plugin-app-email pages at
// image build time so the fixes stay active after `fetch-plugins.mjs` refreshes them.
//
// Run after scripts/fetch-plugins.mjs. Idempotent; fails the build if an expected
// upstream snippet is missing, so an upstream plugin change cannot silently drop a fix.
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(process.argv[2] ?? path.join(process.cwd(), "extensions"));

function patchFile(file, patches) {
	let text = fs.readFileSync(file, "utf8");
	for (const { name, marker, from, to } of patches) {
		if (text.includes(marker)) {
			console.log(`[fork-plugin-patches] ${name}: already patched (${file})`);
			continue;
		}
		if (!text.includes(from)) {
			throw new Error(`[fork-plugin-patches] ${name}: expected upstream snippet not found in ${file}`);
		}
		text = text.replace(from, to);
		console.log(`[fork-plugin-patches] ${name}: patched (${file})`);
	}
	fs.writeFileSync(file, text);
}

const dmarcPatch = {
	name: "dmarc-chart-sr-only-wrapper",
	marker: "Fork: the clip lives on a wrapper",
	from: `\t\t<table className="sr-only">
\t\t\t<caption>{t("dmarc.chart.label")}</caption>
\t\t\t<thead><tr><th scope="col">{t("dmarc.col.day")}</th>{SEGMENTS.map((segment) => <th key={segment.key} scope="col">{t(\`dmarc.legend.\${segment.key}\`)}</th>)}</tr></thead>
\t\t\t<tbody>{series.filter((day) => dayTotal(day) > 0).map((day) => <tr key={day.day}><th scope="row">{day.day}</th>{SEGMENTS.map((segment) => <td key={segment.key}>{day[segment.key]}</td>)}</tr>)}</tbody>
\t\t</table>`,
	to: `\t\t{/* Fork: the clip lives on a wrapper. A <table> ignores width/height from sr-only (its
\t\t    min-content width wins) and Firefox does not clip the <caption> of a clipped table, so
\t\t    the caption would show up over the sections below. */}
\t\t<div className="sr-only">
\t\t\t<table>
\t\t\t\t<caption>{t("dmarc.chart.label")}</caption>
\t\t\t\t<thead><tr><th scope="col">{t("dmarc.col.day")}</th>{SEGMENTS.map((segment) => <th key={segment.key} scope="col">{t(\`dmarc.legend.\${segment.key}\`)}</th>)}</tr></thead>
\t\t\t\t<tbody>{series.filter((day) => dayTotal(day) > 0).map((day) => <tr key={day.day}><th scope="row">{day.day}</th>{SEGMENTS.map((segment) => <td key={segment.key}>{day[segment.key]}</td>)}</tr>)}</tbody>
\t\t\t</table>
\t\t</div>`,
};

const mailboxPagePatch = {
	name: "mailbox-delete-cache-and-replace",
	marker: "Fork: drop the deleted mailbox",
	from: `  const removeMailbox = useMutation({
    mutationFn: () => deleteMailbox(mailboxId),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["mailboxes"] });
      router.push(base);
    },
  });`,
	to: `  const removeMailbox = useMutation({
    mutationFn: () => deleteMailbox(mailboxId),
    onSuccess: async () => {
      // Fork: drop the deleted mailbox (and its aliases) from the cache before leaving, so
      // going back to this page cannot render the stale record and offer a second delete.
      qc.removeQueries({ queryKey: ["mailbox", mailboxId] });
      await qc.invalidateQueries({ queryKey: ["mailboxes"] });
      // Fork: replace instead of push, so the deleted mailbox page does not stay in history.
      router.replace(base);
    },
  });`,
};

const mailboxUtilsPatch = {
	name: "mailbox-delete-404-tolerant",
	marker: "Fork: 404 means the mailbox is already gone",
	from: `export async function deleteMailbox(id: string): Promise<void> {
\tconst res = await authFetch(\`/api/mailboxes/\${id}\`, { method: "DELETE" });
\tconst json = (await res.json()) as { error?: string };
\tif (!res.ok) throw new Error(json.error ?? "Failed to delete mailbox");

\tclearMailboxesCache();
}`,
	to: `export async function deleteMailbox(id: string): Promise<void> {
\tconst res = await authFetch(\`/api/mailboxes/\${id}\`, { method: "DELETE" });
\tconst json = (await res.json().catch(() => ({}))) as { error?: string };
\t// Fork: 404 means the mailbox is already gone (for example a second click on a stale page),
\t// which is the outcome the caller wanted, so do not surface it as a failure.
\tif (!res.ok && res.status !== 404) throw new Error(json.error ?? "Failed to delete mailbox");

\tclearMailboxesCache();
}`,
};

if (!fs.existsSync(root)) {
	throw new Error(`[fork-plugin-patches] extensions directory not found: ${root}`);
}
const apps = fs.readdirSync(root, { withFileTypes: true })
	.filter((entry) => entry.isDirectory() && entry.name.startsWith("plugin-app-email@"))
	.map((entry) => entry.name)
	.sort();
if (apps.length === 0) {
	throw new Error(`[fork-plugin-patches] plugin-app-email is not installed in ${root}`);
}

for (const app of apps) {
	const pages = path.join(root, app, "src", "pages", "(admin)");
	patchFile(path.join(pages, "deliverability", "DmarcChart.tsx"), [dmarcPatch]);
	patchFile(path.join(pages, "mailboxes", "[id]", "page.tsx"), [mailboxPagePatch]);
	patchFile(path.join(pages, "mailboxes", "[id]", "utils.ts"), [mailboxUtilsPatch]);
}
console.log(`[fork-plugin-patches] done for ${apps.join(", ")}`);
