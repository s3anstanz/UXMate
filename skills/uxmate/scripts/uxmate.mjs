#!/usr/bin/env node
import { resolve } from 'node:path';
import { rmSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { isElsewhere, isOtherSite, onChosen, readStart, withoutChoice } from './lib/address.mjs';
import { assign, assignSent, handoff } from './lib/assign.mjs';
import { isFresh } from './lib/audit.mjs';
import { auto } from './lib/auto.mjs';
import { coverage } from './lib/coverage.mjs';
import { crawl } from './lib/crawl.mjs';
import { checkDesign, hardToRead } from './lib/design.mjs';
import { askDesign, finishDesign } from './lib/designing.mjs';
import { drawIdeas } from './lib/drawing.mjs';
import { photographAfter, photographBefore } from './lib/using.mjs';
import { launchBrowser, phonesFor } from './lib/drivers/web.mjs';
import { codeProblems, findFile, findingCodeProblems } from './lib/code.mjs';
import { evidenceProblems } from './lib/evidence.mjs';
import { completeFinish, finish } from './lib/finish.mjs';
import { askOnPage, awaitSignIn, beginAudit, firstShot, goesOn, noBrowser, openBrowser, serveLive, serving, showSignIn, startLive, wasSeen } from './lib/live.mjs';
import { describeMemory, ignoreIssue, loadMemory } from './lib/memory.mjs';
import { nameProblems } from './lib/names.mjs';
import { report } from './lib/report.mjs';
import { agreements, boardData, decisionsNow, skipsFrom, submit, walkedUrls, writeReviewMarkdown } from './lib/review.mjs';
import { finishItem, isDesignOnly, loadLine, openLine, toldFinished, onlyDesign } from './lib/line.mjs';
import { nextStep, startReview } from './lib/reviewing.mjs';
import { isSignInAddress } from './lib/safety.mjs';
import { confirmSignIn, forgetSession, readSession, setSignInUrl, signInStatus, startSignIn } from './lib/session.mjs';
import { SIGN_IN_PHONE } from './lib/drivers/simulator.mjs';
import { verifiedBuild } from './lib/drivers/ios-build.mjs';
import { checkIos, choosePhone, fixNext, runProgram } from './lib/setup-ios.mjs';
import { serveSignIn } from './lib/signin.mjs';
import { describeStyles, inventory } from './lib/styles.mjs';
import { hasState, initProject, listState, readState, savedConfig, writeState } from './lib/state.mjs';
import { update } from './lib/update.mjs';
import { VERSION } from './lib/version.mjs';
import { repeatsNames, UNIQUE, walk } from './lib/walk.mjs';

const HELP = `UXMate ${VERSION}

  uxmate init --url <address>            Set up .uxmate/ in this project (adds it to .gitignore)
       [--sign-in <address>]             Where the person signs in, if the app needs it
  uxmate init --ios --app <path> --bundle <id>  Set up a simulator build of an iPhone app
       [--device <model>]                Such as "iPhone 16". Otherwise the newest without Pro, Plus or Air
  uxmate confirm-backend                 Confirm the current build uses test data
  uxmate walk <id> --approve-actions     Run reviewed iOS actions on a disposable simulator
  uxmate doctor                          Check that a browser can start
  uxmate live [--no-open]                Open a page that shows this audit as it happens
  uxmate login [--url <address>]         Ask the person to sign in, and wait for them
       [--done]                          They say they are in, on the simulator of an iPhone app
  uxmate crawl [--seed <path>]           Explore the app (repeat --seed for pages nothing links to)
  uxmate design                          List the colors, text styles, spacing and components seen on screen
  uxmate design --start                  The same, to make a design system without an audit
       [--done]                          The design system the person said yes to is written
       [--ideas]                         Draw the ideas in .uxmate/design-ideas.json on the screens
       [--before | --after]              Take pictures of every screen before and after using it there
  uxmate mark <item> <status> [--reason] Record an item as reached, blocked, or unreached
  uxmate coverage                        Compare the code with what was reached
  uxmate validate <name>                 Check a state file, such as workflows
  uxmate walk <workflow> | --all         Perform workflows and capture each step, on desktop and phones
       [--only desktop|phone]
  uxmate look <id> | --all               Look around with short walks in looks.json, which stay off the board
  uxmate review [--no-open]              Open the workflow board and wait for the next workflow a person sends
  uxmate done <id> [--note "..."]        Give a workflow back to the person, after working on it
  uxmate decide <workflow> <verdict>     Record a decision given in chat: right, bad_ux, not_real
       [--comment] [--proposal accept|retry|keep_current] [--test-current]
       [--skip <problem>]                A problem they skip. Repeat it for each one, or say "none"
  uxmate approve                         Approve after every workflow is settled
  uxmate auto                            Go to the full report without approvals. Repeat until it is done
  uxmate assign [id]                     Hand out test work for one sent workflow, or for all approved in chat
  uxmate handoff <issue>                 Print a fix request for an open bug without editing
  uxmate recheck <issue>                 Assign one approved bug recheck (partial coverage)
  uxmate report                          Write report.md and report.html
  uxmate finish                          Save this run, so the next one can compare with it
  uxmate memory                          Show past verdicts, known issues, and improvements
  uxmate setup-ios [--fix] [--yes]       Check this Mac can test iPhone apps, and install what is missing
  uxmate ignore <issue> --reason <why>   Stop reporting a known issue
  uxmate update                          Update UXMate to the newest release
  uxmate version                         Print the installed UXMate version

  Add --dir <folder> to work on another project.`;

/** The options as typed. A mistyped one gets one plain line, not the code that noticed it. */
const options = config => { try { return parseArgs(config); } catch (e) { console.error(`${e.message.split(/\.\s/)[0].replace(/\.$/, '')}. Run "uxmate help".`); process.exit(1); } };
const { values: opt, positionals: [command = 'help', ...args] } = options({
  allowPositionals: true,
  options: {
    dir: { type: 'string' }, 'sign-in': { type: 'string' }, url: { type: 'string' }, seed: { type: 'string', multiple: true }, reason: { type: 'string' }, all: { type: 'boolean' }, only: { type: 'string' },
    'no-open': { type: 'boolean' }, serve: { type: 'boolean' }, comment: { type: 'string' }, proposal: { type: 'string' }, skip: { type: 'string', multiple: true }, note: { type: 'string' }, 'test-current': { type: 'boolean' }, help: { type: 'boolean' },
    ios: {type:'boolean'}, app: {type:'string'}, bundle: {type:'string'}, device: {type:'string'}, 'approve-actions': {type:'boolean'},
    fix: { type: 'boolean' }, done: { type: 'boolean' }, start: { type: 'boolean' }, ideas: { type: 'boolean' }, before: { type: 'boolean' }, after: { type: 'boolean' }, yes: { type: 'boolean' }, version: { type: 'boolean' },
  },
});
const sleep = ms => new Promise(r => setTimeout(r, ms));
const dir = resolve(opt.dir ?? '.');
const need = (value, what) => { if (!value) throw new Error(`Missing ${what}. Run "uxmate help".`); return value; };
const say = text => console.log(text);

/** What this audit explored. An earlier audit's screens and marks prove nothing about the app as it is now. */
const explored = () => {
  const x = readState(dir, 'exploration');
  if (!isFresh(dir, 'exploration')) throw new Error('This audit has not explored the app yet, and exploration.json is from an earlier one. Run "uxmate crawl" first.');
  return x;
};
/** What the last crawl and the walks since saw of the app's looks. */
const stylesSeen = () => {
  if (readState(dir, 'config').platform === 'ios') throw new Error('Styles can only be read from web apps.');
  const found = inventory(dir);
  if (!found.screens) throw new Error(found.unread ? 'No screen could be read. Run "uxmate crawl" again.' : 'No styles have been read yet. Run "uxmate crawl" first.');
  return found;
};
const sayKept = n => { if (n) say(`Kept ${n} workflow${n === 1 ? '' : 's'} from the last run, which was never finished, to compare with.`); };

/** An empty board tells the person nothing, unless the review is about a design system only. */
const needWorkflows = () => { if (!isDesignOnly(dir) && !readState(dir, 'workflows').workflows.length) throw new Error('workflows.json has no workflows yet, so there is nothing to show. Add them first.'); };

const commands = {
  help: () => say(HELP),
  version: () => say(VERSION),
  update: () => update(say),
  async 'confirm-backend'() {
    const { confirmBackend } = await import('./lib/drivers/ios-build.mjs');
    confirmBackend(dir);
    say('Test backend confirmed for this build.');
  },
  async init() {
    const before = savedConfig(dir);
    /** A sign-in and a picture from another copy of the app say nothing about this one, also when the audit goes on. */
    const leave = async () => { await forgetSession(dir); rmSync(firstShot(dir), { force: true }); };
    if (opt.ios) {
      const { inspectBuild } = await import('./lib/drivers/ios-build.mjs');
      const ios = { appPath: resolve(dir, need(opt.app,'--app')), bundleId: need(opt.bundle,'--bundle'), device: await choosePhone(opt.device), testBackendConfirmed:false, resetStrategy:'reinstall' };
      const build = inspectBuild(dir, ios);
      const { gitignore } = initProject(dir, { ...withoutChoice(before), platform:'ios', ios, login:[], allowDestructive:false, setup:undefined });
      if (before.platform === 'web') await leave();
      sayKept(await beginAudit(dir));
      if (gitignore) say('Added ".uxmate/*" and "!.uxmate/memory.json" to .gitignore, so screenshots and results stay out of git and only memory is shared.');
      say(`Audits run on a temporary ${ios.device} simulator.`);
      say(`Simulator build: ${build.app} (${ios.bundleId}, version ${build.version}, SHA-256 ${build.digest}). Verify test data before running uxmate confirm-backend.`);
      return;
    }
    const url = readStart(need(opt.url, '--url'));
    // What was agreed for the last audit does not carry over to this one.
    const other = !before.baseUrl || before.platform !== 'web' || isOtherSite(url, before);
    // Where the person said the app signs in lasts for one audit too. A new one starts from what the agent had set.
    const restore = other || !isElsewhere(before) && !await goesOn(dir);
    const { gitignore } = initProject(dir, { ...(restore ? withoutChoice(before) : before), platform: 'web', baseUrl: url.href.replace(/\/$/, ''), setup: undefined });
    if (opt['sign-in']) setSignInUrl(dir, opt['sign-in']);
    if (other) await leave();
    sayKept(await beginAudit(dir));
    say('Ready. Settings are in .uxmate/config.json');
    if (gitignore) say('Added ".uxmate/*" and "!.uxmate/memory.json" to .gitignore, so screenshots and results stay out of git and only memory is shared.');
  },
  async doctor() {
    say(`UXMate ${VERSION}`);
    const browser = await launchBrowser(dir);
    say(`Browser works: ${browser.version()}`);
    await browser.close();
  },
  async login() {
    if (opt.serve) return serveSignIn(dir);
    const config = readState(dir, 'config'), ios = config.platform === 'ios';
    if (ios) verifiedBuild(dir, config.ios);
    if (ios && opt.url) throw new Error('An iPhone app has no sign-in address. Leave out --url');
    if (opt.done && !await confirmSignIn(dir)) throw new Error('Nobody is signing in. Run "uxmate login" first.');
    if (opt.url) setSignInUrl(dir, onChosen(opt.url, config));
    const page = await serving(dir), now = (await signInStatus(dir))?.state;
    if (now === 'done' && !opt.url) return say('Already signed in.');
    // There is only ever one place to sign in: the live page when it is up, and Chrome directly when it is not.
    if (opt.done) { /* they are already where they sign in */ }
    else if (page?.live && !['open', 'done'].includes(now)) { await showSignIn(dir); say(askOnPage(await startLive(dir))); }
    else {
      // A window that is open at another address starts again at this one.
      if (opt.url || now !== 'open') await startSignIn(dir);
      const { signInUrl, baseUrl } = readState(dir, 'config');
      if (ios) say(`A simulator named "${SIGN_IN_PHONE}" is starting with the app. Tell the person now, in chat: "Please sign in on the simulator named ${SIGN_IN_PHONE}, answer anything iOS asks, such as Save Password, then tell me you are in." Then run "uxmate login --done".`);
      else say(`Chrome is opening ${signInUrl ?? baseUrl}. Tell the person now, in chat: "I've opened Chrome. Please sign in there, and the window will close by itself."`);
    }
    await awaitSignIn(dir, say);
    const { state, problem } = await signInStatus(dir) ?? {};
    if (state !== 'done') throw new Error(problem || 'Nobody signed in.');
    say(ios ? 'Signed in. The simulator closed on purpose: each walk uses a copy of it, and it is deleted when this audit ends. Tell the person so, in case they are still looking at it.' : 'Signed in. It is kept in memory only, and wiped when this audit ends.');
    if (!ios && !readState(dir, 'config').mustShow) say('If the app has several accounts or workspaces, look at .uxmate/live-first.png to see which one this is, and put what must show in "mustShow" in config.json.');
  },
  async live() {
    readState(dir, 'config');
    if (opt.serve) return serveLive(dir);
    const quiet = 'Carry on without the live page. When the board is ready to review, run "uxmate report" and send the person .uxmate/report.html.';
    const why = !opt['no-open'] && noBrowser();
    if (why) return say(`No live page: ${why}. ${quiet}`);
    const url = await startLive(dir);
    say(`Live page: ${url}\nIt follows the audit by itself and works only on this computer. Carry on with the next stage.`);
    if (readState(dir, 'config').signInUrl && !await readSession(dir, readState(dir, 'config'))) say(askOnPage(url));
    if (opt['no-open']) return;
    if (!await openBrowser(url) || !await wasSeen(dir)) say(`No browser opened it, so nobody may be watching. ${quiet}`);
  },
  async crawl() {
    await awaitSignIn(dir, say);
    const x = await crawl(dir, readState(dir, 'config'), { seeds: opt.seed, approveActions: opt['approve-actions'] });
    if (x.workflowCount !== undefined) {
      say(`Found ${x.pages.length} native screens and ${x.workflowCount} proposed workflows in .uxmate/proposals/ios.json (${x.actions} actions).`);
      if (x.failedPaths) say(`Incomplete exploration: ${x.failedPaths} paths failed. See skipped in exploration.json.`);
      if (x.limitHit) say(`Partial exploration: ${x.limits.join(', ')}. ${x.remaining} candidates remain.`);
    } else say(`Opened ${x.pages.length} pages and skipped ${x.skipped.length}.${x.limitHit ? ' A limit was reached, so this is not everything.' : ''}`);
    if (x.pages[0] && isSignInAddress(x.pages[0].url, readState(dir, 'config')) && !await readSession(dir, readState(dir, 'config'))) say('The app asks people to sign in, so only its public pages were opened.');
    const named = s => s.control?.name || s.control?.accessibilityIdentifier || s.url;
    if (x.workflowCount === undefined) for (const s of x.skipped) say(`  skipped ${named(s)}: ${s.reason}`);
    else {
      // The same control is skipped at every scroll position, so each reason gets one line.
      const reasons = Map.groupBy(x.skipped, s => s.reason);
      for (const [reason, all] of reasons) { const names = [...new Set(all.map(named))]; say(`  skipped, ${reason}: ${names.slice(0, 5).join(', ')}${names.length > 5 ? ` and ${names.length - 5} more` : ''}`); }
      if (x.skipped.length) say('  Every skipped control is in .uxmate/exploration.json.');
    }
    const problems = new Map(), phones = phonesFor(readState(dir, 'config'));
    for (const p of x.pages) {
      for (const [i, d] of phones.entries()) {
        const wide = (i ? p.otherPhones?.[d.id] : p.phone)?.wide;
        if (wide) say(`  too wide for ${d.name}: ${p.url} is ${wide} px and the phone shows ${d.width}`);
      }
      for (const error of [...p.consoleErrors, ...p.failedRequests]) {
        const url = new URL(p.url);
        const key = JSON.stringify([url.origin, url.pathname, url.hash, error]);
        if (!problems.has(key)) problems.set(key, { error, urls: new Set() });
        problems.get(key).urls.add(p.url);
      }
    }
    for (const { error, urls } of problems.values()) {
      say(`  problem on ${[...urls].join(', ')}: ${error}`);
    }
  },
  async design() {
    if (opt.done) { finishDesign(dir); return say('The design system is marked as written. Run "uxmate review" for what is next.'); }
    if (opt.ideas) {
      await awaitSignIn(dir, say); const { ideas, all, folder, files, missed } = await drawIdeas(dir);
      if (!ideas.length) return say('No ideas, so the board shows none.');
      for (const m of missed) say(`  not pictured: ${m}`);
      for (const i of ideas) say(`  ${i.title}: changes ${i.screens} of ${all} screens`);
      return say(`Drew ${ideas.length} idea${ideas.length === 1 ? '' : 's'}. No code changed. Look at the pictures in .uxmate/${folder}/, and run this again after any change to the ideas. Their names start with the number of the screen:\n  ${files.join('\n  ')}`);
    }
    if (opt.before || opt.after) {
      await awaitSignIn(dir, say);
      if (opt.before) {
        const { screens, again, missed, elsewhere } = await photographBefore(dir, opt.note);
        if (again) return say('The pictures from before were taken already, and they stay as they are.');
        for (const m of missed) say(`  not pictured: ${m}`);
        for (const v of elsewhere) say(`  not on these screens, so look for it in the code yourself: ${v}`);
        return say(`Took pictures of ${screens} screen${screens === 1 ? '' : 's'}. Now change the code, then run "uxmate design --after".`);
      }
      const { screens, different, left } = await photographAfter(dir, opt.note);
      for (const l of left) say(`  left as it is, with your note: ${l}`);
      return say(`${different} of ${screens} screen${screens === 1 ? ' looks' : 's look'} different from before. Run "uxmate review" for what is next.`);
    }
    const seen = stylesSeen();
    if (opt.start) {
      explored(); askDesign(dir);
      // An audit that already has its workflows goes on, and gets a design system besides.
      if (!isFresh(dir, 'workflows')) onlyDesign(dir);
    }
    say(describeStyles(seen));
  },
  mark() {
    const itemId = need(args[0], 'item id'), status = need(args[1], 'status');
    if (!readState(dir, 'inventory').items.some(i => i.id === itemId)) throw new Error(`No inventory item "${itemId}"`);
    const x = explored();
    x.marks = [...x.marks.filter(m => m.itemId !== itemId), { itemId, status, reason: opt.reason ?? '' }];
    writeState(dir, 'exploration', x);
    say(`Marked ${itemId} as ${status}`);
  },
  coverage() {
    const c = coverage(readState(dir, 'inventory'), explored(), walkedUrls(dir, isFresh(dir, 'workflows') ? readState(dir, 'workflows').workflows : []));
    say(`${c.reached.length} reached, ${c.blocked.length} blocked, ${c.unreached.length} unreached`);
    for (const i of [...c.blocked, ...c.unreached]) say(`  ${i.id} (${i.source}): ${i.reason}`);
    for (const u of c.undocumented) say(`  not in the inventory: ${u}`);
  },
  validate() {
    const data = readState(dir, need(args[0], 'state file name'));
    if (args[0] === 'design') {
      const found = stylesSeen(), { wrong, doubts } = checkDesign(data, found);
      if (wrong.length) throw new Error(`design.json does not match what was on screen:\n- ${wrong.join('\n- ')}\nA new crawl starts over, so if you crawled again, walk the workflows again too.`);
      say('design.json is valid');
      const files = data.components.filter(c => c.file).flatMap(c => { const { wrong: no } = findFile(dir, c.file); return no ? [`"${c.name}": ${no}`] : []; });
      for (const d of [...doubts, ...files]) say(`  check again: ${d}`);
      for (const h of hardToRead(found)) say(`  hard to read: ${h.kind} <${h.code}> has ${h.text} on ${h.fill}, a contrast of ${h.has} where ${h.needs} is needed`);
      return;
    }
    say(`${args[0]}.json is valid`);
    if (args[0] === 'workflows' && !data.workflows.length) say('  check again: it has no workflows, so there is nothing to review yet');
    if (args[0] === 'workflows') for (const p of nameProblems(data.workflows)) say(`  name to fix: ${p}`);
    if (args[0] === 'workflows') for (const p of [...evidenceProblems(data.workflows), ...codeProblems(dir, data.workflows)]) say(`  check again: ${p}`);
    if (args[0].startsWith('findings/')) for (const p of findingCodeProblems(dir, [data])) say(`  check again: ${p}`);
    if (data.sameAs && !['findings', 'pending'].some(f => hasState(dir, `${f}/${data.sameAs}`))) say(`  check again: "sameAs" names "${data.sameAs}", and there is no such finding, so both count`);
  },
  look: () => commands.walk('looks'),
  async walk(from = 'workflows') {
    const ids = opt.all ? readState(dir, from).workflows.map(w => w.id) : [need(args[0], 'workflow id or --all')];
    let failed = 0;
    await awaitSignIn(dir, say);
    const only = opt.only;
    if (only && !['desktop', 'phone'].includes(only)) throw new Error('--only must be desktop or phone');
    const { workflows } = readState(dir, from);
    for (const id of ids) {
      const w = workflows.find(x => x.id === id);
      if (w && repeatsNames(w, readState(dir, 'config'))) say(`${id} types fixed values with no ${UNIQUE} and has no cleanup. If it creates records, every walk adds more with the same names.`);
      const walked = await walk(dir, id, { from, ...(only ? { screens: [only] } : {}), approveActions: opt['approve-actions'] });
      const main = phonesFor(readState(dir, 'config'))[0];
      const runs = [[walked.platform === 'ios' ? 'iOS' : 'desktop', walked.steps, walked.outcomes.desktop, walked.desktopNotes],
        [walked.phoneName, walked.phone, walked.outcomes.phone, walked.phoneNotes, main],
        ...(walked.otherPhones ?? []).map(o => [o.device.name, o.steps, o.outcomes, o.notes, o.device])];
      for (const [screen, steps, o, notes, device] of runs) {
        if (!steps) continue;
        const errors = steps.reduce((n, s) => n + (s.consoleErrors?.length ?? 0) + (s.failedRequests?.length ?? 0), 0);
        const outcome = !o.total ? 'outcome unchecked (add "expect" to steps)' : `${o.passed} of ${o.total} expected outcome${o.total === 1 ? '' : 's'} seen`;
        say(`${id}, ${screen}: ${steps.filter(s => s.ok).length} of ${steps.length} actions completed · ${errors} error${errors === 1 ? '' : 's'} · ${outcome}`);
        if (walked.platform === 'ios' && steps.some(s => s.logsAvailable === false)) say('  Device logs were unavailable for some steps.');
        if (notes?.tags.length) say(`  test data is named with ${notes.tags.join(', ')}`);
        for (const c of notes?.cleanup ?? []) say(c.ok ? `  removed the test data named ${c.tag}` : `  cleanup for ${c.tag} failed: ${c.error}`);
        for (const f of o.failed) { failed++; say(`  ${f.step} expected ${f.expect}. ${f.saw}`); }
        for (const s of steps) {
          if (s.captureOmitted) say(`  ${s.id} screenshot omitted: ${s.captureOmitted}`);
          if (!s.ok) { failed++; say(`  ${s.id} failed: ${s.error}${s.failure ? ` What was on screen: .uxmate/${s.failure}` : ''}`); }
          if (s.wide) say(`  ${s.id} is too wide on ${screen}: the page is ${s.wide} px and the phone shows ${device.width}`);
          for (const e of [...(s.consoleErrors ?? []), ...(s.failedRequests ?? [])]) say(`  ${s.id} problem: ${e}`);
        }
      }
      if (from === 'looks') say(`  pictures: .uxmate/${walked.folder}/`);
    }
    if (from === 'workflows') for (const p of evidenceProblems(workflows.filter(w => ids.includes(w.id)))) say(`Check again: ${p}`);
    if (from === 'workflows') for (const p of nameProblems(workflows)) say(`Name to fix before anyone sees it: ${p}`);
    if (opt.all && from === 'workflows') say('Next, show the person the workflow board: "uxmate review" if they are at this computer, or "uxmate report" and send them .uxmate/report.html. A text list is not enough to judge workflows.');
    if (failed) {
      process.exitCode = 2;
      say(`Exit code 2, because ${failed} step${failed === 1 ? ' or expected outcome' : 's or expected outcomes'} failed. Everything else was recorded and saved.`);
    }
  },
  async review() {
    needWorkflows();
    const weak = Object.entries(agreements(dir)).filter(([, a]) => a.independent < a.researchers);
    boardData(dir); // fail early, before opening a page
    writeReviewMarkdown(dir);
    // Something may be waiting already, sent while the agent was busy.
    let step = nextStep(dir);
    if (step) { if (loadLine(dir).open) await startLive(dir).catch(() => {}); say(JSON.stringify(step, null, 2)); if (step.status === 'finished') toldFinished(dir); return; }
    openLine(dir);
    if (weak.length) say(`Weak agreement: in ${weak.length} workflow${weak.length === 1 ? '' : 's'}, the researchers who found it were not all separate agents. The board says so. ${weak[0][1].note}`);
    // The page stays up in the background, so the person can go on while the agent works. Without that, it is up only while this waits.
    let review = null, url;
    try { url = await startLive(dir); } catch { review = await startReview(dir, hasState(dir, 'live') ? readState(dir, 'live') : {}); url = review.url; }
    say(`Workflow board: ${url}\nWaiting for a person to send something...`);
    if (!opt['no-open'] && !(await serving(dir))?.open) openBrowser(url);
    if (review) { step = await review.done; await review.close(); }
    for (let n = 1; !step; n++) { await sleep(500); step = nextStep(dir); if (n % 20 === 0) await startLive(dir).catch(() => {}); }
    say(JSON.stringify(step, null, 2)); if (step.status === 'finished') toldFinished(dir);
  },
  done() {
    const { fixed, left, back } = finishItem(dir, need(args[0], 'workflow id'), opt.note);
    say(`${args[0]} went back to the person${fixed.length ? `, with ${fixed.length} fixed` : ''}${left.length ? `, ${left.length} not fixed` : ''}. ${back ? 'They look at it again. ' : ''}Run "uxmate review" for the next one.`);
    const own = new Set(hasState(dir, 'assignments') ? readState(dir, 'assignments').assignments.filter(a => a.workflowId === args[0]).map(a => a.id) : []);
    for (const p of findingCodeProblems(dir, listState(dir, 'findings').filter(f => own.has(f.assignmentId)))) say(`  check again: ${p}`);
  },
  decide() {
    const id = need(args[0], 'workflow id'), verdict = need(args[1], 'verdict');
    if (!readState(dir, 'workflows').workflows.some(w => w.id === id)) throw new Error(`No workflow "${id}"`);
    submit(dir, { action: 'feedback', kept: decisionsNow(dir), decisions: { [id]: { verdict, comment: opt.comment ?? '', testCurrent: Boolean(opt['test-current']), ...(opt.proposal ? { proposal: opt.proposal } : {}), ...(opt.skip ? { skipped: skipsFrom(dir, id, opt.skip) } : {}) } } });
    say(`Recorded ${verdict} for ${id}`);
  },
  approve() {
    const { unchecked } = submit(dir, { action: 'approve', kept: decisionsNow(dir) });
    say(`Approved. ${unchecked.length ? `Left out, because the person has not checked them: ${unchecked.join(', ')}. ` : ''}Run "uxmate assign" next.`);
  },
  async auto() {
    const { done, report: file, next } = auto(dir);
    if (!done) return say(`Not finished. ${next}`);
    await forgetSession(dir);
    say(`Done. Send the person this file: ${file}\nIt opens on the workflow board, with the findings beside it. No verdicts were recorded for them.${next ? `\n${next}` : ''}`);
  },
  assign() {
    const jobs = args[0] ? assignSent(dir, args[0], say) : assign(dir);
    say(`${jobs.length} assignments`);
    for (const j of jobs) say(`  ${j.id}`);
  },
  handoff() {
    say(handoff(dir, need(args[0], 'issue id')));
  },
  recheck() {
    const [job] = assign(dir, need(args[0], 'issue id'));
    say(`Partial coverage. Assigned ${job.id} for ${job.workflowId}. Repeat the original steps and record the observed outcome.`);
  },
  report() {
    needWorkflows();
    const r = report(dir);
    if (r.partial) say(`Partial coverage: ${r.partial} only.`);
    say(`${r.counts.repaired} fixed in this review, ${r.bugs.length} new ${r.bugs.length === 1 ? 'bug' : 'bugs'}, ${r.known.length} still there, ${r.fixed.length} fixed since the last run, ${r.ux.length} new ${r.ux.length === 1 ? 'idea' : 'ideas'}, ${r.counts.open} ${r.counts.open === 1 ? 'problem' : 'problems'} not fixed yet, ${r.counts.leftAlone} left alone by choice, ${r.unconfirmed.length} unconfirmed, ${r.untested.length} not tested\nSaved to .uxmate/report.html. It holds the whole workflow board and the findings, so send that file, not only a summary of it. "uxmate finish" moves it to .uxmate/runs/${loadMemory(dir).run}/.`);
    for (const i of r.improvements) say(`  improvement "${i.title}": ${i.status.replace('_', ' ')}`);
  },
  async finish() {
    const { run, untested } = finish(dir);
    await forgetSession(dir);
    if (readState(dir, 'memory').issues.length) say('Run "uxmate memory" for issue IDs and "uxmate handoff <issue>" for a fix request.');
    say(`Run ${run} is saved. See .uxmate/runs/${run}/report.html, with the same findings as text in report.md.${untested ? ` ${untested} ${untested === 1 ? 'check was' : 'checks were'} not completed.` : ''}`);
  },
  async 'setup-ios'() {
    const r = opt.fix ? await fixNext(runProgram, process.platform, { yes: opt.yes, onStep: say }) : await checkIos();
    for (const c of r.checks) say(`${c.ok ? 'Ready  ' : 'Missing'}  ${c.detail}`);
    if (r.ready) return say(`\nThis Mac is ready. Audits use a temporary ${r.phone}, and leave your own simulators alone.`);
    const { needs, explain } = r.checks.at(-1).fix;
    say(`\nNext step: ${explain}`);
    if (needs === 'approval') say('If that is fine, run "uxmate setup-ios --fix --yes".');
    process.exitCode = 2;
  },
  memory: () => say(describeMemory(dir)),
  ignore() {
    ignoreIssue(dir, need(args[0], 'issue id'), need(opt.reason, '--reason'));
    say(`Ignoring ${args[0]}`);
  },
};

try {
  if (opt.version) commands.version();
  else if (opt.help) commands.help();
  else if (!Object.hasOwn(commands, command)) throw new Error(`Unknown command "${command}". Run "uxmate help".`);
  else {
    // These would mix a new round with the files of a run whose finish was interrupted.
    if (['crawl', 'walk', 'look', 'review', 'decide', 'approve', 'auto', 'assign', 'recheck', 'report'].includes(command)) completeFinish(dir);
    await commands[command]();
  }
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
}
