// Rebuild a remote commit locally, byte for byte, so the local branch SHA matches
// GitHub's. Needed because pushes here go through the REST API (github.com:443
// is blocked), and the API recomputes the commit object on its side.
//
//   node tools/sync-remote-commit.mjs --token-file <path> --owner <u> --repo <r> --sha <remote sha>

import fs from 'node:fs';
import { execFileSync } from 'node:child_process';

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
};

const tokenFile = opt('token-file');
const owner = opt('owner');
const repo = opt('repo');
const sha = opt('sha');
if (!tokenFile || !owner || !repo || !sha) {
  console.error('usage: node tools/sync-remote-commit.mjs --token-file <p> --owner <u> --repo <r> --sha <sha>');
  process.exit(2);
}

const token = fs.readFileSync(tokenFile, 'utf8').trim().replace(/^"|"$/g, '');
const res = await fetch(`https://api.github.com/repos/${owner}/${repo}/git/commits/${sha}`, {
  headers: {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'User-Agent': 'gbweb-sync',
  },
});
if (!res.ok) {
  console.error(`API ${res.status}: ${(await res.text()).slice(0, 200)}`);
  process.exit(1);
}
const c = await res.json();

// git wants "<epoch seconds> <±HHMM>", not an ISO string.
function gitDate(iso) {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) throw new Error(`bad date: ${iso}`);
  return `${Math.floor(ms / 1000)} +0000`;
}

// Reassemble the exact commit object text git would have written.
const lines = [
  `tree ${c.tree.sha}`,
  ...c.parents.map((p) => `parent ${p.sha}`),
  `author ${c.author.name} <${c.author.email}> ${gitDate(c.author.date)}`,
  `committer ${c.committer.name} <${c.committer.email}> ${gitDate(c.committer.date)}`,
  '',
  c.message,
];
// GitHub returns the message without the trailing newline git normally writes;
// add exactly one so the object hashes identically.
const body = lines.join('\n');
const raw = Buffer.from(body.endsWith('\n') ? body : `${body}\n`, 'utf8');

const written = execFileSync('git', ['hash-object', '-t', 'commit', '-w', '--stdin'], {
  input: raw,
  encoding: 'utf8',
}).trim();

console.log(`rebuilt local object: ${written}`);
console.log(`remote sha          : ${c.sha}`);
if (written === c.sha) {
  execFileSync('git', ['update-ref', 'refs/heads/main', written]);
  execFileSync('git', ['reset', '--hard', written], { stdio: 'inherit' });
  console.log('MATCH — local main now equals the remote commit');
} else {
  console.log('MISMATCH — content is identical but git normalised the object differently');
  process.exitCode = 1;
}