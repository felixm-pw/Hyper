// GitHub repositories: github.com/owner/repo (and any page inside a repo).
// Data from GitHub's public REST API, no sign-in.

import { For, Show } from "solid-js";
import Icon from "@/components/icons/Icon";
import { accentFromId } from "@/styles/accent";
import { defineProvider } from "@/features/chat/messages/embeds/types";

type Repo = {
  owner: string;
  name: string;
  avatar: string;
  description: string | null;
  stars: number;
  forks: number;
  language: string | null;
  topics: string[];
  archived: boolean;
  fork: boolean;
  license: string | null;
};

// First path segments that are GitHub pages, not users.
const RESERVED = new Set([
  "about", "apps", "blog", "collections", "contact", "customer-stories", "enterprise", "events",
  "explore", "features", "issues", "login", "logout", "marketplace", "new", "notifications", "orgs",
  "organizations", "pricing", "pulls", "search", "security", "settings", "signup", "site", "sponsors",
  "team", "topics", "trending", "users",
]);
const NAME = /^[A-Za-z0-9_.-]{1,100}$/;

// GitHub's colours for common languages; others get one from their name.
const LANGUAGE_COLORS: Record<string, string> = {
  TypeScript: "#3178c6", JavaScript: "#f1e05a", Rust: "#dea584", Python: "#3572a5", Go: "#00add8",
  C: "#555555", "C++": "#f34b7d", "C#": "#178600", Java: "#b07219", Kotlin: "#a97bff",
  Swift: "#f05138", Ruby: "#701516", PHP: "#4f5d95", Shell: "#89e051", HTML: "#e34c26",
  CSS: "#663399", Lua: "#000080", Zig: "#ec915c", Nix: "#7e7eff", Vue: "#41b883", Dart: "#00b4ab",
  Haskell: "#5e5086", Elixir: "#6e4a7e", Svelte: "#ff3e00", "Jupyter Notebook": "#da5b0b",
};
const languageColor = (lang: string) => LANGUAGE_COLORS[lang] ?? accentFromId(lang);

const compact = new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 });

export default defineProvider<Repo>({
  id: "github-repo",
  ttlMs: 6 * 60 * 60 * 1000,

  match(url) {
    if (url.hostname !== "github.com" && url.hostname !== "www.github.com") return null;
    const [owner, rawRepo] = url.pathname.split("/").filter(Boolean);
    const repo = rawRepo?.replace(/\.git$/, "");
    if (!owner || !repo || RESERVED.has(owner.toLowerCase())) return null;
    if (!NAME.test(owner) || !NAME.test(repo)) return null;
    return `${owner}/${repo}`.toLowerCase();
  },

  async load(key) {
    const res = await fetch(`https://api.github.com/repos/${key}`, {
      headers: { Accept: "application/vnd.github+json" },
    });
    if (!res.ok) throw new Error(`GitHub ${res.status}`);
    const r = await res.json();
    return {
      owner: r.owner.login,
      name: r.name,
      avatar: `${r.owner.avatar_url}${r.owner.avatar_url.includes("?") ? "&" : "?"}s=96`,
      // GitHub writes emoji as :shortcodes: in descriptions; drop them.
      description: r.description?.replace(/:[a-z0-9_+-]+:/g, "").replace(/\s{2,}/g, " ").trim() || null,
      stars: r.stargazers_count,
      forks: r.forks_count,
      language: r.language,
      topics: (r.topics ?? []).slice(0, 3),
      archived: !!r.archived,
      fork: !!r.fork,
      license: r.license?.spdx_id && r.license.spdx_id !== "NOASSERTION" ? r.license.spdx_id : null,
    };
  },

  accent: (repo) => (repo.language ? languageColor(repo.language) : undefined),

  Card(props) {
    const repo = () => props.data;
    return (
      <>
        <span class="embed-mark" aria-hidden="true">
          <Icon name="github" />
        </span>
        <span class="gh-head">
          <img class="gh-avatar" src={repo().avatar} alt="" draggable={false} />
          <span class="gh-title">
            <span class="gh-owner">{repo().owner} /</span>
            <span class="gh-name">{repo().name}</span>
          </span>
        </span>
        <Show when={repo().description}>
          <span class="gh-desc">{repo().description}</span>
        </Show>
        <Show when={repo().topics.length || repo().archived || repo().fork}>
          <span class="embed-tags">
            <Show when={repo().archived}>
              <span class="embed-tag warn">Archived</span>
            </Show>
            <Show when={repo().fork}>
              <span class="embed-tag">Fork</span>
            </Show>
            <For each={repo().topics}>{(t) => <span class="embed-tag">{t}</span>}</For>
          </span>
        </Show>
        <span class="gh-stats">
          <Show when={repo().language}>
            <span class="gh-stat">
              <span class="gh-lang-dot" style={{ background: languageColor(repo().language!) }} />
              {repo().language}
            </span>
          </Show>
          <span class="gh-stat" title={`${repo().stars.toLocaleString()} stars`}>
            <Icon name="star" />
            {compact.format(repo().stars)}
          </span>
          <span class="gh-stat" title={`${repo().forks.toLocaleString()} forks`}>
            <Icon name="fork" />
            {compact.format(repo().forks)}
          </span>
          <Show when={repo().license}>
            <span class="gh-stat">{repo().license}</span>
          </Show>
        </span>
      </>
    );
  },
});
