#!/usr/bin/env node
// Push the local git history to GitHub using only the REST API (api.github.com).
// Needed when github.com:443 is blocked for git but the API endpoint is reachable.
//
//   node tools/push-via-api.mjs --token-file "D:\github\token\newest.txt" \
//        --owner angelky7 --repo gameboy-web [--pages] [--branch main]
//
// The token is read from a file so it never appears on a command line or in output.

import fs from 'node:fs';
import { execFileSync } from 'node:child_process';

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
};
const has = (name) => args.includes(`--${name}`);

const tokenFile = opt('token-file');
const owner = opt('owner');
const repo = opt('repo');
const branch = opt('branch', 'main');

if (!tokenFile || !owner || !repo) {
  console.error('usage: node tools/push-via-api.mjs --token-file <path> --owner <user> --repo <name> [--branch main] [--pages]');
  process.exit(2);
}

const token = fs.readFileSync(tokenFile, 'utf8').trim().replace(/^"|"$/g, '');
if (!token) { console.error('token file is empty'); process.exit(2); }

const API = 'https://api.github.com';
const headers = {
  Authorization: `Bearer ${token}`,
  Accept: 'application/vnd.github+json',
  'X-GitHub-Api-Version': '2022-11-28',
  'User-Agent': 'gbweb-push-tool',
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function api(method, path, body, { allow = [] } = {}) {
  const res = await fetch(API + path, {
    method,
    headers: { ...headers, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!res.ok) {
    if (allow.includes(res.status)) return { status: res.status, data };
    const msg = data && data.message ? data.message : text.slice(0, 300);
    throw new Error(`${method} ${path} -> ${res.status}: ${msg}`);
  }
  return { status: res.status, data };
}

function git(argsIn, encoding = 'utf8') {
  return execFileSync('git', argsIn, { encoding, maxBuffer: 200 * 1024 * 1024 });
}

async function main() {
  const me = (await api('GET', '/user')).data;
  console.log(`token user: ${me.login}`);

  const repoInfo = (await api('GET', `/repos/${owner}/${repo}`)).data;
  console.log(`repo: ${repoInfo.full_name}  private=${repoInfo.private}  default_branch=${repoInfo.default_branch}`);

  // Existing branch head (empty repo -> 404).
  let existingHead = null;
  const ref = await api('GET', `/repos/${owner}/${repo}/git/ref/heads/${branch}`, undefined, { allow: [404] });
  if (ref.status === 200) {
    existingHead = ref.data.object.sha;
    console.log(`existing ${branch} head: ${existingHead}`);
  }

  // Figure out where to start replaying.
  //
  // The API rebuilds commit objects server-side, so a commit pushed through it
  // never has the same SHA as the local one. To avoid rewriting the whole
  // history on every push, compare *trees*: if the remote head's tree equals a
  // local commit's tree, that local commit is the real base.
  let range = 'HEAD';
  let parentSha = existingHead;
  if (existingHead) {
    let remoteTree = null;
    try {
      const headInfo = await api('GET', `/repos/${owner}/${repo}/git/commits/${existingHead}`);
      remoteTree = headInfo.data.tree.sha;
    } catch { /* fall through to the brute-force path */ }

    let baseLocal = null;
    if (remoteTree) {
      const localCommits = git(['rev-list', 'HEAD']).trim().split('\n').filter(Boolean);
      for (const sha of localCommits) {
        const tree = git(['rev-parse', `${sha}^{tree}`]).trim();
        if (tree === remoteTree) { baseLocal = sha; break; }
      }
    }

    if (baseLocal === git(['rev-parse', 'HEAD']).trim()) {
      console.log('remote already has this tree: nothing to push');
      return;
    }
    if (baseLocal) {
      range = `${baseLocal}..HEAD`;
      console.log(`remote tree matches local ${baseLocal.slice(0, 8)}; replaying commits after it`);
    } else {
      console.log(`remote head ${existingHead.slice(0, 8)} has no local counterpart; replaying all commits`);
    }
  }
  const commits = git(['rev-list', '--reverse', range]).trim().split('\n').filter(Boolean);
  if (commits.length === 0) {
    console.log('nothing to push: remote is already up to date');
    return;
  }
  console.log(`replaying ${commits.length} local commit(s)`);

  const blobCache = new Map(); // local blob sha -> remote blob sha (identical content => identical sha)
  let lastCommit = null;

  for (const commit of commits) {
    const meta = git(['log', '-1', '--format=%an%x1f%ae%x1f%aI%x1f%cn%x1f%ce%x1f%cI%x1f%B', commit])
      .split('\x1f');
    const [an, ae, aDate, cn, ce, cDate, message] = meta;

    const listing = git(['ls-tree', '-r', '--full-tree', '-z', commit]).split('\0').filter(Boolean);
    const entries = [];
    for (const line of listing) {
      const [head, path] = line.split('\t');
      const [mode, type, sha] = head.split(' ');
      if (type !== 'blob') continue;
      entries.push({ mode, path, sha });
    }

    const treeEntries = [];
    for (const entry of entries) {
      let remoteSha = blobCache.get(entry.sha);
      if (!remoteSha) {
        const content = git(['cat-file', 'blob', entry.sha], 'buffer');
        const created = await api('POST', `/repos/${owner}/${repo}/git/blobs`, {
          content: content.toString('base64'),
          encoding: 'base64',
        });
        remoteSha = created.data.sha;
        blobCache.set(entry.sha, remoteSha);
      }
      treeEntries.push({
        path: entry.path,
        mode: entry.mode === '100755' ? '100755' : '100644',
        type: 'blob',
        sha: remoteSha,
      });
    }

    const tree = await api('POST', `/repos/${owner}/${repo}/git/trees`, { tree: treeEntries });
    const newCommit = await api('POST', `/repos/${owner}/${repo}/git/commits`, {
      message,
      tree: tree.data.sha,
      parents: parentSha ? [parentSha] : [],
      author: { name: an, email: ae, date: aDate },
      committer: { name: cn, email: ce, date: cDate },
    });
    lastCommit = newCommit.data.sha;
    parentSha = lastCommit;
    console.log(`  commit ${commit.slice(0, 8)} -> ${lastCommit.slice(0, 8)} (${entries.length} files)`);
  }

  if (existingHead) {
    await api('PATCH', `/repos/${owner}/${repo}/git/refs/heads/${branch}`, { sha: lastCommit, force: true });
  } else {
    await api('POST', `/repos/${owner}/${repo}/git/refs`, { ref: `refs/heads/${branch}`, sha: lastCommit });
  }
  console.log(`updated ${branch} -> ${lastCommit}`);

  if (has('pages')) {
    const source = { branch, path: '/' };
    const create = await api('POST', `/repos/${owner}/${repo}/pages`, { source }, { allow: [409] });
    if (create.status === 409) {
      await api('PUT', `/repos/${owner}/${repo}/pages`, { source });
      console.log('pages: updated existing configuration');
    } else {
      console.log(`pages: enabled (${create.data.html_url})`);
    }

    let url = `https://${owner}.github.io/${repo}/`;
    for (let i = 0; i < 40; i++) {
      await sleep(5000);
      const status = await api('GET', `/repos/${owner}/${repo}/pages`, undefined, { allow: [404] });
      if (status.status === 200) {
        url = status.data.html_url || url;
        console.log(`pages status: ${status.data.status} (${url})`);
        if (status.data.status === 'built') break;
        if (status.data.status === 'errored') {
          const builds = await api('GET', `/repos/${owner}/${repo}/pages/builds/latest`, undefined, { allow: [404] });
          throw new Error(`pages build errored: ${builds.data && builds.data.error ? builds.data.error.message : 'unknown'}`);
        }
      } else {
        console.log('pages: not configured yet, retrying…');
      }
    }
    console.log(`PAGES_URL=${url}`);
  }
}

main().catch((err) => {
  console.error('failed:', err.message);
  process.exitCode = 1;
});