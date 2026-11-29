// Refreshes data/stats.json from LeetCode, Codeforces, CodeChef and GitHub.
// Run with Node 20+:  node scripts/update-stats.mjs
// The GitHub Action in .github/workflows/update-stats.yml runs it daily.
import { readFile, writeFile } from 'node:fs/promises';

const FILE = new URL('../data/stats.json', import.meta.url);
const UA = { 'User-Agent': 'sagar-portfolio-stats' };
const old = JSON.parse(await readFile(FILE, 'utf8'));
const out = structuredClone(old);
const tryStep = async (name, fn) => { try { await fn(); console.log('ok  ', name); } catch (e) { console.warn('skip', name, e.message); } };

await tryStep('leetcode', async () => {
  const r = await fetch('https://leetcode.com/graphql', {
    method: 'POST',
    headers: { ...UA, 'Content-Type': 'application/json', Referer: 'https://leetcode.com' },
    body: JSON.stringify({
      query: 'query($u:String!){matchedUser(username:$u){submitStatsGlobal{acSubmissionNum{difficulty count}} userCalendar{streak}} userContestRanking(username:$u){rating attendedContestsCount topPercentage}}',
      variables: { u: 'SagarKr01' }
    })
  });
  const d = (await r.json()).data;
  const n = Object.fromEntries(d.matchedUser.submitStatsGlobal.acSubmissionNum.map(x => [x.difficulty, x.count]));
  const c = d.userContestRanking || {};
  Object.assign(out.lc, {
    solved: n.All, easy: n.Easy, medium: n.Medium, hard: n.Hard,
    rating: c.rating ? Math.round(c.rating) : out.lc.rating,
    top: c.topPercentage ?? out.lc.top, contests: c.attendedContestsCount ?? out.lc.contests,
    streak: d.matchedUser.userCalendar?.streak ?? out.lc.streak
  });
});

await tryStep('codeforces', async () => {
  const j = u => fetch(u, { headers: UA }).then(r => r.json()).then(x => { if (x.status !== 'OK') throw new Error(x.comment); return x.result; });
  const [[u], rating, subs] = await Promise.all([
    j('https://codeforces.com/api/user.info?handles=Sagar01Kr'),
    j('https://codeforces.com/api/user.rating?handle=Sagar01Kr'),
    j('https://codeforces.com/api/user.status?handle=Sagar01Kr')
  ]);
  const solved = new Set(subs.filter(s => s.verdict === 'OK').map(s => s.problem.contestId + s.problem.index)).size;
  Object.assign(out.cf, { solved, rating: u.rating, maxRating: u.maxRating, rank: u.rank, contests: rating.length });
});

await tryStep('codechef', async () => {
  const t = await (await fetch('https://www.codechef.com/users/sagar07_kr', { headers: { 'User-Agent': 'Mozilla/5.0' } })).text();
  const plain = t.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  const rating = +(/(\d{3,4})\s*\(Div \d\)/.exec(plain) || [])[1];
  const max = +(/Highest Rating (\d+)/.exec(plain) || [])[1];
  const contests = +(/Contests \((\d+)\)/.exec(plain) || [])[1];
  const solved = +(/Total Problems Solved: (\d+)/.exec(plain) || [])[1];
  const stars = r => r >= 2500 ? 7 : r >= 2200 ? 6 : r >= 2000 ? 5 : r >= 1800 ? 4 : r >= 1600 ? 3 : r >= 1400 ? 2 : 1;
  if (!max) throw new Error('profile layout changed');
  Object.assign(out.cc, { rating: rating || out.cc.rating, maxRating: max, stars: stars(max), contests: contests || out.cc.contests, solved: solved || out.cc.solved });
});

await tryStep('github', async () => {
  const items = [];
  for (let page = 1; page <= 3; page++) {
    const r = await fetch('https://api.github.com/search/issues?per_page=100&page=' + page + '&q=' + encodeURIComponent('type:pr author:Sagar07Kr -user:Sagar07Kr'), { headers: UA });
    const d = await r.json();
    items.push(...d.items);
    if (items.length >= d.total_count) break;
  }
  Object.assign(out.gh, {
    prs: items.length,
    merged: items.filter(i => i.pull_request?.merged_at).length,
    open: items.filter(i => i.state === 'open').length,
    repos: new Set(items.map(i => i.repository_url)).size
  });
});

out.updated = new Date().toISOString().slice(0, 10);
await writeFile(FILE, JSON.stringify(out, null, 2) + '\n');
console.log(out);
