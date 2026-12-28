import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { main, parseGitSafeArgs, createGitSession, executeGitSafe, sanitizeGitEnvironment } from '../assets/tools/git-safe-core.mjs';
import { reviewMain, parseReviewArgs } from '../assets/tools/review-diff.mjs';
import { validateRunId } from '../scripts/lib.mjs';
import { fixture, started, success, refused, rejected, linkDir, json, runtime, units, prior, manifest, full, envChildren, installedPolicies,
  policyPath, manifestPath, draftTools, merge, staged, runFile, rewritePlan, sha, forbidReads } from './helpers/fixture.mjs';

const limit = 1024 * 1024;
const root = glob => ({ anchor: 'root', glob });
const policy = { schema: 2, patterns: [root('hidden/**')], projectPatterns: [root('private/**')] };
const review = ['review-diff', '--base', 'HEAD'];
const committed = [...review, '--head', 'tip'];
const out = '.ai/.run/review/test.diff';
const ignore = '.ai/.run/.gitignore';
const oid = 'a'.repeat(40);
const header = (mode, base = oid, head = oid, merge = oid, omitted = 0) =>
  `# review-diff mode=${mode} base=${base} head=${head} merge-base=${merge}\n# omitted-protected=${omitted}\n\n`;
const localHeader = header('local-worktree');
const committedHeader = header('committed-head');
const cli = '.ai/tools/git-safe.mjs';

function warning(args, count) {
  if (!count) return '';
  const prefix = 'git-safe: omitted ' + count + ' protected path(s) in the ';
  if (args[0] === 'log' && args.includes('-p') && !args.includes('-n0')) return prefix + 'whole selected history, also beyond -n\n';
  return ['diff', 'show'].includes(args[0]) ? prefix + 'selected range; this output is not complete\n' : '';
}

function reviewHeader(args, count) {
  return header(args === review ? 'local-worktree' : 'committed-head', oid, oid, oid, count);
}

function ok(result, stderr = '') {
  assert.equal(result.exitCode, 0, result.stderr);
  assert.equal(result.stderr, stderr);
  return result.stdout;
}
function fails(result, code) {
  assert.equal(result.exitCode, 2, result.stderr || code);
  assert.equal(result.stdout.length, 0);
  assert.match(result.stderr, new RegExp('^git-safe: ' + code + ': [^\\r\\n]+\\n$'));
}
function save(f, message = 'fixture') {
  f.git('add', '-A');
  f.git('commit', '-qm', message);
  return f.git('rev-parse', 'HEAD');
}
function checkout(t, files = {}, format = 'sha1') {
  const f = fixture(t, { ...runtime, [policyPath]: policy, ...files }, { git: false });
  f.git('init', '-q', '--object-format=' + format);
  f.git('config', 'core.ignorecase', 'false');
  f.git('config', 'core.filemode', 'false');
  const head = save(f);
  const run = (argv, extra = {}) => main(argv, { cwd: f.root, env: f.env, ...extra });
  return { ...f, head, run };
}

// Inject Git records for names and failure modes a host filesystem cannot reliably reproduce.
const reply = (text = '', patch = {}) => ({ status: 0, signal: null, error: null, overflow: false, stdout: Buffer.from(text), ...patch });
const tree = (name, id = oid) => `100644 blob ${id}\t${name}\0`;
const index = (name, stage = 0) => `100644 ${oid} ${stage}\t${name}\0`;
function simulate(f, overrides = {}) {
  const calls = [], reads = [];
  const answers = {
    version: 'git version 2.31.0\n', root: f.root + '\n', resolve: oid + '\n', 'merge-base': oid + '\n',
    'ls-tree': tree('safe'), cached: '', others: '', inventory: 'safe\0', content: 'visible\n', ...overrides,
  };
  const deps = {
    cwd: f.root, env: f.env,
    readFile(p) {
      reads.push(p);
      return Buffer.from(json(answers.policy ?? policy));
    },
    execute({ argv, limit, cwd, env }) {
      const op = argv.slice(argv.indexOf('color.ui=false') + 1);
      const kind = op[0] === '--version' ? 'version' : op[0] === 'rev-parse' ? (op[1] === '--show-toplevel' ? 'root' : 'resolve')
        : op[0] === 'ls-files' ? op[1].slice(2) : limit !== null ? 'content' : op.includes('--name-only') ? 'inventory' : op[0];
      calls.push({ kind, op, limit, cwd, env, argv });
      const value = Object.hasOwn(answers, kind) ? answers[kind] : '';
      return typeof value === 'function' ? value(op) : typeof value === 'string' || Buffer.isBuffer(value) ? reply(value) : value;
    },
  };
  const run = (args, extra) => main(args, { ...deps, ...extra });
  return { run, deps, calls, reads, kinds: () => calls.map(c => c.kind) };
}

const methods = ['lstatSync', 'realpathSync', 'mkdirSync', 'openSync', 'fstatSync', 'readFileSync',
  'writeSync', 'fsyncSync', 'closeSync', 'unlinkSync'];
const disk = overrides => ({ ...Object.fromEntries(methods.map(m => [m, fs[m]])), realpathSync: fs.realpathSync.native, ...overrides });
function virtual(data, executable, leaf) {
  const stat = file => ({ isFile: () => file, isDirectory: () => !file, isSymbolicLink: () => false,
    size: data.length, dev: 1, ino: 2, mode: executable ? 0o755 : 0o644 });
  const opened = [];
  return { opened, fs: disk({
    realpathSync: p => p, lstatSync: p => stat(p === leaf), fstatSync: () => stat(true),
    openSync: p => opened.push(p), closeSync() {}, readFileSync: () => data,
  }) };
}

const argumentsTable = [
  ["A01",["diff","c4-base..c4-head"],true],
  ["A02",["diff","c4-base...c4-head","--stat"],true],
  ["A03",["diff","--name-status","c4-base..c4-head"],true],
  ["A04",["diff","c4-base..c4-head","--name-only","--","src"],true],
  ["A05",["log","-p","HEAD~1..HEAD"],true],
  ["A06",["log","--oneline","-n2","c4-head"],true],
  ["A07",["log","--max-count=0","c4-base...c4-head"],true],
  ["A08",["show","c4-head"],true],
  ["A09",["show","--stat","c4-head","--","safe.txt"],true],
  ["A10",["show","c4-head","--name-status"],true],
  ["A11",["cat","c4-head","--","safe.txt"],true],
  ["A12",["ls","c4-head","--","src"],true],
  ["A13",["grep","c4-head","-needle","--","safe.txt"],true],
  ["A14",["grep","c4-head",""],true],
  ["A15",["log","--reverse","c4-head"],false],
  ["A16",["diff","--cached","c4-base..c4-head"],false],
  ["A17",["show","--format=short","c4-head"],false],
  ["A18",["log","-n","2","c4-head"],false],
  ["A19",["log","^c4-base","c4-head"],false],
  ["A20",["show","HEAD:.env"],false],
  ["A21",["cat","--help","--","safe.txt"],false],
  ["A22",["diff","-c"],false],
  ["A23",["ls","c4-head","--"],false],
  ["A24",["cat","c4-head","--","./safe.txt"],false],
  ["A25",["cat","c4-head","--","a/../safe.txt"],false],
  ["A26",["grep","c4-head","a\u0000b"],false],
  ["A27",["show","HEAD^"],true],
  ["A28",["show","HEAD~"],true],
  ["A29",["diff","HEAD"],false],
  ["A30",["grep","c4-head","--"],true],
  ["A31",["grep","c4-head","--","--","safe.txt"],true],
  ["A32",["cat","c4-head","--","safe.txt","src/a.txt"],false],
  ["A33",["cat","c4-head","--","safe.txt",".env"],false],
  ["A34",["head"],true],
  ["A35",["head","HEAD"],false],
  ["A36",["head","--"],false],
  ["A37",["head","--help"],false],
  ["A38",["head","--","safe.txt"],false],
  ["A39",["head","--out","result.txt"],false],
];
const names = [
  ["N01","safe.txt","needle\n"],
  ["N02","MixedCase.txt","needle\n"],
  ["N03","space name.txt","needle\n"],
  ["N04","tab\tname.txt","needle\n"],
  ["N05","line\nname.txt","needle\n"],
  ["N06","docs/résumé.txt","needle\n"],
  ["N07","-dash.txt","needle\n"],
  ["N08","a*b.txt","needle\n"],
  ["N09",":(glob)literal.txt","needle\n"],
];
const grammar = [
  ["G01",["review-diff","--base","main"],{"base":"main","head":null,"out":null,"paths":[]}],
  ["G02",["review-diff","--base","main","--head","topic"],{"base":"main","head":"topic","out":null,"paths":[]}],
  ["G03",["review-diff","--head","topic","--base","main"],{"base":"main","head":"topic","out":null,"paths":[]}],
  ["G04",["review-diff","--base","a","--out",".ai/.run/review/a.diff"],{"base":"a","head":null,"out":".ai/.run/review/a.diff","paths":[]}],
  ["G05",["review-diff","--base","a","--","x","y"],{"base":"a","head":null,"out":null,"paths":["x","y"]}],
  ["G06",["review-diff","--base","a","--","--","-x","a*","a?",":(glob)a"],{"base":"a","head":null,"out":null,"paths":["--","-x","a*","a?",":(glob)a"]}],
  ["G07",["review-diff","--base","a","--","b","a","b"],{"base":"a","head":null,"out":null,"paths":["b","a"]}],
  ["G08",["review-diff","--out",".ai/.run/review/run-7.diff","--base","HEAD~2","--head","v1.2","--","p"],{"base":"HEAD~2","head":"v1.2","out":".ai/.run/review/run-7.diff","paths":["p"]}],
  ["G09",["review-diff","--base","a","--head","a"],{"base":"a","head":"a","out":null,"paths":[]}],
  ["G10",["review-diff","--base","0123abcd","--head","0123456789abcdef0123456789abcdef01234567"],{"base":"0123abcd","head":"0123456789abcdef0123456789abcdef01234567","out":null,"paths":[]}],
  ["G11",["review-diff","--base","a","--","--"],{"base":"a","head":null,"out":null,"paths":["--"]}],
  ["G12",["review-diff","--base","feature/x-y_z","--head","refs/heads/main"],{"base":"feature/x-y_z","head":"refs/heads/main","out":null,"paths":[]}],
  ["G13",["review-diff","--base","a","--","space name.txt","tab\there.txt","dir/é.txt",":(glob)a","-dash","MixedCase.TXT"],{"base":"a","head":null,"out":null,"paths":["space name.txt","tab\there.txt","dir/é.txt",":(glob)a","-dash","MixedCase.TXT"]}],
  ["G14",["review-diff","--base","HEAD^","--head","HEAD~3^2"],{"base":"HEAD^","head":"HEAD~3^2","out":null,"paths":[]}],
  ["G20",["review-diff","--base","--head","x"],"ARGUMENT"],
  ["G21",["review-diff","--base","a","--out","--head","x"],"OUT"],
  ["G22",["review-diff","--base","a","--out","--","p"],"ARGUMENT"],
  ["G23",["review-diff","--base"],"ARGUMENT"],
  ["G24",["review-diff","--base","--"],"ARGUMENT"],
  ["G25",["review-diff","--base","a","--head"],"ARGUMENT"],
  ["G26",["review-diff","--base","a","--head","--","p"],"ARGUMENT"],
  ["G27",["review-diff","--base","a","--out"],"ARGUMENT"],
  ["G28",["review-diff","--base","--","p"],"ARGUMENT"],
  ["G29",["review-diff","--base","a","--head","--x"],"ARGUMENT"],
  ["G30",["review-diff","--base","a","--base","b"],"ARGUMENT"],
  ["G31",["review-diff","--base","a","--head","h","--head","h"],"ARGUMENT"],
  ["G32",["review-diff","--base","a","--out",".ai/.run/review/a.diff","--out",".ai/.run/review/a.diff"],"ARGUMENT"],
  ["G33",["review-diff","--base=main"],"ARGUMENT"],
  ["G34",["review-diff","--base","a","--head=x"],"ARGUMENT"],
  ["G35",["review-diff","--base","a","--out=.ai/.run/review/a.diff"],"ARGUMENT"],
  ["G36",["review-diff","--base","a","--foo"],"ARGUMENT"],
  ["G37",["review-diff","--base","a","x"],"ARGUMENT"],
  ["G38",["review-diff","x","--base","a"],"ARGUMENT"],
  ["G39",["review-diff","--base","a","--"],"ARGUMENT"],
  ["G40",["review-diff"],"ARGUMENT"],
  ["G41",["review-diff","--head","h"],"ARGUMENT"],
  ["G42",["review-diff","--","p"],"ARGUMENT"],
  ["G43",["review-diff","--head","h","--out","bad"],"OUT"],
  ["G44",["review-diff","--out","bad","--base"],"OUT"],
  ["G45",["review-diff","--base","a..b"],"ARGUMENT"],
  ["G46",["review-diff","--base","a","--head","HEAD:.env"],"ARGUMENT"],
  ["G47",["review-diff","--base","a","--head","-x"],"ARGUMENT"],
  ["G48",["review-diff","--base","^a"],"ARGUMENT"],
  ["G49",["review-diff","--base","a","--head","HEAD@{1}"],"ARGUMENT"],
  ["G50",["review-diff","--base",""],"ARGUMENT"],
  ["G51",["review-diff","--base","a","--","./x"],"ARGUMENT"],
  ["G52",["review-diff","--base","a","--","a/../x"],"ARGUMENT"],
  ["G53",["review-diff","--base","a","--","/abs"],"ARGUMENT"],
  ["G54",["review-diff","--base","a","--","a\\b"],"ARGUMENT"],
  ["G55",["review-diff","--base","a","--",""],"ARGUMENT"],
  ["G56",["review-diff","--base","a","--","x/"],"ARGUMENT"],
  ["G57",["review-diff","--base","a","--","C:/x"],"ARGUMENT"],
  ["G58",["review-diff","--base","a","--","ok","a\u0000b"],"ARGUMENT"],
  ["G59",["review-diff","--base","a","--head","x\u0000y"],"ARGUMENT"],
  ["G60",["review-diff","--base","a","--",".."],"ARGUMENT"],
  ["C01",[],"COMMAND"],
  ["C02",[""],"COMMAND"],
  ["C03",["status"],"COMMAND"],
  ["C04",["diff","a..b"],"COMMAND"],
  ["C05",["REVIEW-DIFF","--base","a"],"COMMAND"],
  ["C06",["review-diff ","--base","a"],"COMMAND"],
  ["C07",["--base","a"],"COMMAND"],
];
const outputs = [
  ["O01",".ai/.run/review/a.diff",true],
  ["O02",".ai/.run/review/run-7.diff",true],
  ["O03",".ai/.run/review/20261019T123456789Z.diff",true],
  ["O04",".ai/.run/review/A1_b-c.d.diff",true],
  ["O05",".ai/.run/review/0.diff",true],
  ["O06",".ai/.run/review/COM0.diff",true],
  ["O07",".ai/.run/review/console.diff",true],
  ["O08",".ai/.run/review/con-x.diff",true],
  ["O09",".ai/.run/review/lpt10.diff",true],
  ["O10",".ai/.run/review/nul2.diff",true],
  ["O11",".ai/.run/review/a.b.c.diff",true],
  ["X01","/abs/a.diff",false],
  ["X02","C:/x/.ai/.run/review/a.diff",false],
  ["X03","\\\\srv\\share\\a.diff",false],
  ["X04",".ai/.run/review/../a.diff",false],
  ["X05","../.ai/.run/review/a.diff",false],
  ["X06",".ai/.run/../review/a.diff",false],
  ["X07",".ai\\.run\\review\\a.diff",false],
  ["X08",".ai/.run/review\\a.diff",false],
  ["X09",".ai/.run/review/sub/a.diff",false],
  ["X10",".ai/.run/review//a.diff",false],
  ["X11",".AI/.run/review/a.diff",false],
  ["X12",".ai/.RUN/review/a.diff",false],
  ["X13",".ai/.run/Review/a.diff",false],
  ["X14","./.ai/.run/review/a.diff",false],
  ["X15",".ai/.run/reviews/a.diff",false],
  ["X16",".ai/review/a.diff",false],
  ["X17","ai/.run/review/a.diff",false],
  ["X18",".ai/.run/review/",false],
  ["X19",".ai/.run/review",false],
  ["X20",".ai/.run/review/a b.diff",false],
  ["X21"," .ai/.run/review/a.diff",false],
  ["X22",".ai/.run/review/a.diff:stream",false],
  ["X23",".ai/.run/review/a:b.diff",false],
  ["X24",".ai/.run/review/a.diff::$DATA",false],
  ["X25",".ai/.run/review/a",false],
  ["X26",".ai/.run/review/a.dif",false],
  ["X27",".ai/.run/review/a.diffx",false],
  ["X28",".ai/.run/review/.diff",false],
  ["X29",".ai/.run/review/a.diff.",false],
  ["X30",".ai/.run/review/_a.diff",false],
  ["X31",".ai/.run/review/-a.diff",false],
  ["X32",".ai/.run/review/.a.diff",false],
  ["X33",".ai/.run/review/a+b.diff",false],
  ["X34",".ai/.run/review/a..b.diff",false],
  ["X35",".ai/.run/review/a..diff",false],
  ["X36",".ai/.run/review/a%.diff",false],
  ["X37",".ai/.run/review/é.diff",false],
  ["X38",".ai/.run/review/a\tb.diff",false],
  ["X39",".ai/.run/review/a*.diff",false],
  ["X40",".ai/.run/review/a?.diff",false],
  ["X41",".ai/.run/review/CON.diff",false],
  ["X42",".ai/.run/review/con.diff",false],
  ["X43",".ai/.run/review/PRN.diff",false],
  ["X44",".ai/.run/review/aux.extra.diff",false],
  ["X45",".ai/.run/review/NUL.diff",false],
  ["X46",".ai/.run/review/COM1.diff",false],
  ["X47",".ai/.run/review/com9.diff",false],
  ["X48",".ai/.run/review/Lpt9.diff",false],
  ["X49",".ai/.run/review/LPT1.diff",false],
  ["X50",".ai/.run/review/nul.txt.diff",false],
  ["X51","",false],
  ["X52",".ai/.run/review/a\u0000.diff",false],
  ["X53",".ai/.run/review/a.diff\n",false],
  ["X54",".ai/.run/review/a\u0001.diff",false],
];
const aliases = [
  ["A01","review","reserved"],
  ["A02","REVIEW","reserved"],
  ["A03","Review","reserved"],
  ["A04","review.","reserved"],
  ["A05","review ","reserved"],
  ["A06","review. .","reserved"],
  ["A07","review...","reserved"],
  ["A08","rEvIeW","reserved"],
  ["A09","review. ","reserved"],
  ["A10","REVIEW .  .","reserved"],
  ["A11","review-1","valid"],
  ["A12","reviewx","valid"],
  ["A13","review/x","invalid"],
  ["A14","abc","invalid"],
  ["A15","xreview","valid"],
  ["A16","reviews","valid"],
  ["A17"," review","invalid"],
  ["A18","review\t","invalid"],
  ["A19",".review","invalid"],
  ["A20","rev iew","invalid"],
  ["A21","review.1","valid"],
  ["A22","review-","valid"],
  ["A23","run-0001","valid"],
];
const renderer = [
  ["N01","new.txt","6e65770a",false,"diff --git a/new.txt b/new.txt\nnew file mode {MODE}\n--- /dev/null\n+++ b/new.txt\n@@ -0,0 +1 @@\n+new\n"],
  ["N02","empty.txt","",false,"diff --git a/empty.txt b/empty.txt\nnew file mode {MODE}\n"],
  ["N03","blank.txt","0a",false,"diff --git a/blank.txt b/blank.txt\nnew file mode {MODE}\n--- /dev/null\n+++ b/blank.txt\n@@ -0,0 +1 @@\n+\n"],
  ["N04","unterminated.txt","6c617374",false,"diff --git a/unterminated.txt b/unterminated.txt\nnew file mode {MODE}\n--- /dev/null\n+++ b/unterminated.txt\n@@ -0,0 +1 @@\n+last\n\\ No newline at end of file\n"],
  ["N05","multi.txt","610a620a630a",false,"diff --git a/multi.txt b/multi.txt\nnew file mode {MODE}\n--- /dev/null\n+++ b/multi.txt\n@@ -0,0 +1,3 @@\n+a\n+b\n+c\n"],
  ["N06","crlf.txt","610d0a620d0a",false,"diff --git a/crlf.txt b/crlf.txt\nnew file mode {MODE}\n--- /dev/null\n+++ b/crlf.txt\n@@ -0,0 +1,2 @@\n+a\r\n+b\r\n"],
  ["N07","bom.txt","efbbbf780a",false,"diff --git a/bom.txt b/bom.txt\nnew file mode {MODE}\n--- /dev/null\n+++ b/bom.txt\n@@ -0,0 +1 @@\n+﻿x\n"],
  ["N08","bin.dat","61006200",false,"diff --git a/bin.dat b/bin.dat\nnew file mode {MODE}\nBinary files /dev/null and b/bin.dat differ\n"],
  ["N09","space name.txt","610a",false,"diff --git a/space name.txt b/space name.txt\nnew file mode {MODE}\n--- /dev/null\n+++ b/space name.txt\t\n@@ -0,0 +1 @@\n+a\n"],
  ["N10","résumé v2.txt","620a",false,"diff --git \"a/r\\303\\251sum\\303\\251 v2.txt\" \"b/r\\303\\251sum\\303\\251 v2.txt\"\nnew file mode {MODE}\n--- /dev/null\n+++ \"b/r\\303\\251sum\\303\\251 v2.txt\"\t\n@@ -0,0 +1 @@\n+b\n"],
  ["N11","ünï.txt","750a",false,"diff --git \"a/\\303\\274n\\303\\257.txt\" \"b/\\303\\274n\\303\\257.txt\"\nnew file mode {MODE}\n--- /dev/null\n+++ \"b/\\303\\274n\\303\\257.txt\"\n@@ -0,0 +1 @@\n+u\n"],
  ["N12","tab\there.txt","780a",false,"diff --git \"a/tab\\there.txt\" \"b/tab\\there.txt\"\nnew file mode {MODE}\n--- /dev/null\n+++ \"b/tab\\there.txt\"\n@@ -0,0 +1 @@\n+x\n"],
  ["N13","line\nbreak.txt","780a",false,"diff --git \"a/line\\nbreak.txt\" \"b/line\\nbreak.txt\"\nnew file mode {MODE}\n--- /dev/null\n+++ \"b/line\\nbreak.txt\"\n@@ -0,0 +1 @@\n+x\n"],
  ["N14","q\"uote.txt","780a",false,"diff --git \"a/q\\\"uote.txt\" \"b/q\\\"uote.txt\"\nnew file mode {MODE}\n--- /dev/null\n+++ \"b/q\\\"uote.txt\"\n@@ -0,0 +1 @@\n+x\n"],
  ["N15","bell\u0007bs\bvt\u000bff\fcr\r.txt","780a",false,"diff --git \"a/bell\\abs\\bvt\\vff\\fcr\\r.txt\" \"b/bell\\abs\\bvt\\vff\\fcr\\r.txt\"\nnew file mode {MODE}\n--- /dev/null\n+++ \"b/bell\\abs\\bvt\\vff\\fcr\\r.txt\"\n@@ -0,0 +1 @@\n+x\n"],
  ["N16","delctl\u0001.txt","780a",false,"diff --git \"a/del\\177ctl\\001.txt\" \"b/del\\177ctl\\001.txt\"\nnew file mode {MODE}\n--- /dev/null\n+++ \"b/del\\177ctl\\001.txt\"\n@@ -0,0 +1 @@\n+x\n"],
  ["N17","emoji-😀.txt","780a",false,"diff --git \"a/emoji-\\360\\237\\230\\200.txt\" \"b/emoji-\\360\\237\\230\\200.txt\"\nnew file mode {MODE}\n--- /dev/null\n+++ \"b/emoji-\\360\\237\\230\\200.txt\"\n@@ -0,0 +1 @@\n+x\n"],
  ["N18","a b  c.txt","780a",false,"diff --git a/a b  c.txt b/a b  c.txt\nnew file mode {MODE}\n--- /dev/null\n+++ b/a b  c.txt\t\n@@ -0,0 +1 @@\n+x\n"],
  ["N19","quote q\"x y.txt","780a",false,"diff --git \"a/quote q\\\"x y.txt\" \"b/quote q\\\"x y.txt\"\nnew file mode {MODE}\n--- /dev/null\n+++ \"b/quote q\\\"x y.txt\"\t\n@@ -0,0 +1 @@\n+x\n"],
  ["N20","run.sh","23210a",true,"diff --git a/run.sh b/run.sh\nnew file mode {MODE}\n--- /dev/null\n+++ b/run.sh\n@@ -0,0 +1 @@\n+#!\n"],
  ["N21","dir/sub/deep.txt","6c696e65310a6c696e65320a",false,"diff --git a/dir/sub/deep.txt b/dir/sub/deep.txt\nnew file mode {MODE}\n--- /dev/null\n+++ b/dir/sub/deep.txt\n@@ -0,0 +1,2 @@\n+line1\n+line2\n"],
  ["N22","only-cr.txt","610d62",false,"diff --git a/only-cr.txt b/only-cr.txt\nnew file mode {MODE}\n--- /dev/null\n+++ b/only-cr.txt\n@@ -0,0 +1 @@\n+a\rb\n\\ No newline at end of file\n"],
  ["N23","empty-lines.txt","0a0a0a",false,"diff --git a/empty-lines.txt b/empty-lines.txt\nnew file mode {MODE}\n--- /dev/null\n+++ b/empty-lines.txt\n@@ -0,0 +1,3 @@\n+\n+\n+\n"],
  ["N24","latin1.txt","ff0a",false,"diff --git a/latin1.txt b/latin1.txt\nnew file mode {MODE}\n--- /dev/null\n+++ b/latin1.txt\n@@ -0,0 +1 @@\n","2bff0a"],
  ["N25","nul-only.bin","00",false,"diff --git a/nul-only.bin b/nul-only.bin\nnew file mode {MODE}\nBinary files /dev/null and b/nul-only.bin differ\n"],
];
const matches = [
  ["A01","root","env/**","env/key",true],
  ["A02","root","env/**","src/env/key",false],
  ["A04","any","**/env/**","src/env/key",true],
  ["C01","any","**/*.PEM","src/Key.pem",true],
  ["B04","root","secrets/**","secrets::$INDEX_ALLOCATION/t",true],
  ["B07","root","notes.txt","notes.txt.",true],
  ["B09","root","foo",":foo",false],
  ["E05","any","**/.env*",".env.example",true],
  ["E16","any","**/.env*",".envdir/file.txt",true],
];
const invalid = [
  ["G01",{"anchor":"root","glob":"a**b"},"POLICY_GLOBSTAR"],
];

const parses = {
  A01: ['c4-base..c4-head', 'patch', true], A02: ['c4-base...c4-head', 'stat'],
  A03: ['c4-base..c4-head', 'name-status'], A04: ['c4-base..c4-head', 'name-only', false, ['src']],
  A05: ['HEAD~1..HEAD', 'medium', true], A06: ['c4-head', 'oneline', false, [], 2],
  A07: ['c4-base...c4-head', 'medium', false, [], 0], A08: ['c4-head', 'patch', true],
  A09: ['c4-head', 'stat', false, ['safe.txt']], A10: ['c4-head', 'name-status'],
  A11: ['c4-head', null, false, ['safe.txt']], A12: ['c4-head', 'name-only', false, ['src']],
  A13: ['c4-head', null, false, ['safe.txt'], null, '-needle'], A14: ['c4-head', null, false, [], null, ''],
  A27: ['HEAD^', 'patch', true], A28: ['HEAD~', 'patch', true],
  A30: ['c4-head', null, false, [], null, '--'], A31: ['c4-head', null, false, ['safe.txt'], null, '--'],
  A34: ['HEAD', null],
};
for (const [id, args, accepted] of argumentsTable) {
  const group = args[0] === 'head' ? 'R76/C17/head' : 'R76/C4/arguments';
  test(`should ${accepted ? 'parse' : 'reject'} ${id} when given ${args[0]} arguments (${group})`, async () => {
    if (accepted) {
      const [rev, format, patch = false, paths = [], maxCount = null, pattern = null] = parses[id];
      assert.deepEqual(parseGitSafeArgs(Object.freeze(args)), { subcommand: args[0], revisions: [rev], paths, format, patch, maxCount, pattern });
    } else {
      assert.throws(() => parseGitSafeArgs(args), { code: 'GIT_SAFE_ARGUMENT' });
      fails(await main(args, { cwd: 'invalid' }), 'GIT_SAFE_ARGUMENT');
    }
  });
}

for (const [id, args, expected] of grammar) {
  test(`should classify ${id} when parsing review arguments (R76/C5/arguments)`, async () => {
    if (typeof expected === 'object') assert.deepEqual(parseReviewArgs(args), expected);
    else {
      const code = expected === 'OUT' ? 'REVIEW_OUT' : 'GIT_SAFE_' + expected;
      assert.throws(() => parseReviewArgs(args), { code });
      fails(await reviewMain(args, { cwd: 'invalid' }), code);
    }
  });
}
for (const [id, name, accepted] of outputs) {
  test(`should ${accepted ? 'accept' : 'reject'} the destination when parsing ${id} (R91/C5/artifacts)`, async () => {
    const args = [...review, '--out', name];
    if (accepted) assert.equal(parseReviewArgs(args).out, name);
    else {
      assert.throws(() => parseReviewArgs(args), { code: 'REVIEW_OUT' });
      fails(await main(args, { cwd: 'invalid' }), 'REVIEW_OUT');
    }
  });
}
for (const [id, name, result] of aliases) {
  test(`should classify run ID as ${result} when checking ${id} (R92/C5/reserved)`, () => {
    if (result === 'valid') assert.equal(validateRunId(name), name);
    else assert.throws(() => validateRunId(name), result === 'reserved' ? { code: 'RUN_ID_RESERVED' } : /invalid run id/);
  });
}
for (const [id, name, hex, exec, expected, tail = ''] of renderer) {
  test(`should render exact patch bytes when adding ${id} (R65/C5/local)`, async t => {
    const f = fixture(t, {}, { git: false });
    const v = virtual(Buffer.from(hex, 'hex'), exec, f.at(name));
    const s = simulate(f, { 'ls-tree': '', others: name + '\0' });
    const mode = exec && process.platform !== 'win32' ? '100755' : '100644';
    const patch = Buffer.concat([Buffer.from(localHeader + expected.replaceAll('{MODE}', mode)), Buffer.from(tail, 'hex')]);
    assert.deepEqual(ok(await s.run(review, { fs: v.fs })), patch);
    assert.deepEqual(v.opened, [f.at(name)]);
  });
}

for (const [id, anchor, glob, file, protectedPath] of matches) {
  const group = id.startsWith('E') ? 'R97/C4/environment-names R97/C5/environment-names' : 'R74/C4/corpus R74/C5/corpus';
  for (const field of ['patterns', 'projectPatterns']) {
    test(`should ${protectedPath ? 'hide' : 'include'} ${id} when classified by ${field} (${group})`, async t => {
      const f = fixture(t, {}, { git: false });
      const rule = { schema: 2, patterns: [], projectPatterns: [], [field]: [{ anchor, glob }] };
      const s = simulate(f, { policy: rule, inventory: file + '\0', 'ls-tree': tree(file), cached: index(file) });
      const cat = await s.run(['cat', 'HEAD', '--', file]);
      if (protectedPath) {
        fails(cat, 'GIT_SAFE_SECRET');
        assert.deepEqual(s.kinds(), ['version', 'root']);
      } else assert.equal(ok(cat).toString(), 'visible\n');
      assert.equal(ok(await s.run(['ls', 'HEAD'])).toString(), protectedPath ? '' : file + '\0');
      for (const args of [['grep', 'HEAD', 'x'], ['show', 'HEAD'], ['log', 'HEAD'], ['diff', 'a..b'], committed, review]) {
        const count = Number(protectedPath);
        const prefix = args === committed || args === review ? reviewHeader(args, count) : '';
        assert.equal(ok(await s.run(args), warning(args, count)).toString(), prefix + (protectedPath ? '' : 'visible\n'));
        assert.equal(s.calls.at(-1).kind === 'content', !protectedPath);
      }
      for (const args of [review, committed]) {
        const selected = await s.run([...args, '--', file]);
        if (protectedPath) fails(selected, 'GIT_SAFE_SECRET');
        else assert.ok(ok(selected).toString().endsWith('visible\n'));
      }
      const v = virtual(Buffer.from('data'), false, f.at(file));
      const untracked = simulate(f, { policy: rule, others: file + '\0', 'ls-tree': '', inventory: '' });
      const patch = await untracked.run(review, { fs: v.fs });
      const unsafe = process.platform === 'win32' && file.includes(':');
      if (protectedPath) assert.equal(ok(patch).toString(), reviewHeader(review, 1));
      else if (unsafe) fails(patch, 'REVIEW_PATH');
      else assert.match(ok(patch).toString(), /\+data\n/);
      assert.deepEqual(v.opened, protectedPath || unsafe ? [] : [f.at(file)]);
    });
  }
}
for (const [id, entry, code] of invalid) {
  test(`should stop before resolution when a policy contains ${id} (R74/C4/corpus R74/C5/corpus)`, async t => {
    const f = fixture(t, {}, { git: false });
    for (const field of ['patterns', 'projectPatterns']) for (const args of [['ls', 'HEAD'], review, committed]) {
      const s = simulate(f, { policy: { schema: 2, patterns: [], projectPatterns: [], [field]: [entry] } });
      const result = await s.run(args);
      fails(result, code);
      assert.ok(result.stderr.includes(field + '[0]'), result.stderr);
      assert.deepEqual(s.kinds(), ['version', 'root']);
    }
  });
}

test('should preserve unusual names when parsing N01-N09 tree records (R75/C4/nul-records)', async t => {
  const f = fixture(t, {}, { git: false });
  const files = names.map(([, name]) => name);
  const sorted = [...files, '\uE000', '😀'].sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
  const s = simulate(f, { 'ls-tree': [...sorted, ...files].reverse().map(n => tree(n, 'b'.repeat(64))).join('') });
  assert.equal(ok(await s.run(['ls', 'HEAD'])).toString(), sorted.join('\0') + '\0');
  for (const [, name, body] of names) {
    assert.equal(ok(await s.run(['ls', 'HEAD', '--', name, name])).toString(), name + '\0');
    const cat = simulate(f, { content: body });
    assert.equal(ok(await cat.run(['cat', 'HEAD', '--', name])).toString(), body);
    assert.deepEqual(cat.calls.at(-1).op, ['cat-file', 'blob', oid + ':' + name]);
  }
});

test('should reject object syntax when a revision contains a path (R01 P3)', async t => {
  const s = simulate(fixture(t, {}, { git: false }));
  for (const args of [['show', 'HEAD:.env'], ['show', ':.env'], ['diff', 'HEAD:.env', 'HEAD:safe'],
    ['log', '-p', 'HEAD:.env'], ['diff', '--no-index', '.env', 'safe'], ['diff', '-c']])
    fails(await s.run(args), 'GIT_SAFE_ARGUMENT');
  assert.deepEqual(s.calls, []);
  assert.deepEqual(s.reads, []);
});

test('should refuse blob and tree IDs when resolving a commit (R01)', async t => {
  const f = checkout(t, { safe: 'test\n' });
  for (const object of ['HEAD:safe', 'HEAD^{tree}']) fails(await f.run(['show', f.git('rev-parse', object)]), 'GIT_SAFE_REVISION');
});

test('should reject line and content options when paths bypass exclusions (R33)', async t => {
  const s = simulate(fixture(t, {}, { git: false }));
  for (const args of [['log', '-L', '1,1:.env'], ['log', '-L1,1:.env'], ['log', '--line-range=1,1:.env'], ['diff', '--contents', '.env']])
    fails(await s.run(args), 'GIT_SAFE_ARGUMENT');
  assert.deepEqual(s.calls, []);
});

test('should reject path counts other than one when parsing cat before policy access (R41/C16/cat)', async t => {
  const s = simulate(fixture(t, {}, { git: false }));
  for (const paths of [[], ['a', 'b'], ['a', '.env'], ['.env', 'a'], ['a', 'a'], ['.env', '.env'], ['a', 'b', 'c']]) {
    const r = await s.run(['cat', 'HEAD', '--', ...paths]);
    fails(r, 'GIT_SAFE_ARGUMENT');
    assert.match(r.stderr, /one path per call/);
  }
  fails(await s.run(['cat', 'HEAD', 'a']), 'GIT_SAFE_ARGUMENT');
  assert.deepEqual(s.calls, []);
  assert.deepEqual(s.reads, []);
  const session = await createGitSession(s.deps);
  const req = parseGitSafeArgs(['cat', 'HEAD', '--', 'a']);
  for (const bad of [{ paths: ['a', 'a'] }, { paths: ['a', 'b'] }, { extra: true }, { revisions: ['HEAD:a'] }, { format: 'stat' }])
    await assert.rejects(executeGitSafe({ ...req, ...bad }, session), { code: 'GIT_SAFE_INPUT' });
  await assert.rejects(executeGitSafe(req, { ...session }), { code: 'GIT_SAFE_INPUT' });
  assert.deepEqual(s.kinds(), ['version', 'root']);
});

test('should read only committed blob bytes when the working tree differs (R41/C4/cat R41/C16/cat)', async t => {
  const bytes = Buffer.from([0, 255, 13, 10, 42]);
  const f = checkout(t, { 'dir/bin': bytes, empty: '', 'private/item': 'fixture' });
  f.write('dir/bin', 'local');
  const cat = name => f.run(['cat', 'HEAD', '--', name]);
  assert.deepEqual(ok(await cat('dir/bin')), bytes);
  assert.deepEqual(ok(await cat('empty')), Buffer.alloc(0));
  for (const name of ['missing', 'dir']) fails(await cat(name), 'GIT_SAFE_GIT');
  for (const name of ['private/item', 'PRIVATE/item', 'hidden/unused']) fails(await cat(name), 'GIT_SAFE_SECRET');
  const id = f.git('rev-parse', 'HEAD:private/item');
  f.git('update-index', '--add', '--cacheinfo', '120000,' + id + ',link');
  f.git('update-index', '--add', '--cacheinfo', '160000,' + f.head + ',module');
  f.git('commit', '-qm', 'special types');
  assert.equal(ok(await cat('link')).toString(), 'fixture');
  fails(await cat('module'), 'GIT_SAFE_GIT');
});

test('should list literal selectors when spelling and case differ (R42/C4/ls R75/C4/exact-case)', async t => {
  const f = checkout(t, { 'src/Mixed': 'A', 'src/other': 'B', 'private/file': 'C' });
  const blob = f.git('rev-parse', 'HEAD:src/other');
  for (const name of ['src/mixed', 'src/a*b', 'src/:(glob)x'])
    f.git('-c', 'core.protectNTFS=false', 'update-index', '--add', '--cacheinfo', `100644,${blob},${name}`);
  f.git('commit', '-qm', 'case and magic');
  const ls = async (...paths) => ok(await f.run(['ls', 'HEAD', '--', ...paths])).toString();
  assert.equal(await ls('src', 'src/Mixed', 'private'), 'src/:(glob)x\0src/Mixed\0src/a*b\0src/mixed\0src/other\0');
  assert.equal(await ls('src/a*b', 'src/:(glob)x'), 'src/:(glob)x\0src/a*b\0');
  assert.equal(await ls('src/MIXED', 'private'), '');
  for (const [name, text] of [['src/Mixed', 'A'], ['src/mixed', 'B']])
    assert.equal(ok(await f.run(['cat', 'HEAD', '--', name])).toString(), text);
  fails(await f.run(['cat', 'HEAD', '--', 'src/MIXED']), 'GIT_SAFE_GIT');
});

test('should exclude protected changes when reading history across additions and deletions (R41/C4/cat R43/C4/history P2)', async t => {
  const f = checkout(t, { safe: 'old\n', 'hidden/a': 'excluded-one\n' });
  f.write('private/b', 'excluded-two\n');
  f.write('safe', 'visible-change\n');
  fs.unlinkSync(f.at('hidden/a'));
  const second = save(f, 'mixed');
  f.write('private/b', 'excluded-three\n');
  save(f, 'private only');
  fs.unlinkSync(f.at('private/b'));
  save(f, 'removed');
  const env = { ...f.env, GIT_LITERAL_PATHSPECS: '1' };
  for (const args of [['show', second], ['log', '-p', f.head + '..HEAD'], ['log', '-n1', '-p', 'HEAD'],
    ['diff', f.head + '..HEAD'], ['diff', f.head + '...HEAD']]) {
    const patch = ok(await f.run(args, { env }), warning(args, args[0] === 'diff' ? 1 : 2)).toString();
    assert.match(patch, /\+visible-change/);
    assert.doesNotMatch(patch, /excluded-|hidden\/a|private\/b/);
  }
  for (const args of [['log', '-n1', second + '..HEAD'], ['show', 'HEAD'], ['diff', second + '..HEAD']])
    assert.equal(ok(await f.run(args), warning(args, 1)).length, 0);
  fails(await f.run(['cat', second, '--', 'private/b']), 'GIT_SAFE_SECRET');
});

// Observe both history passes while letting Git perform path simplification and rename detection.
async function history(f, count, ...args) {
  const logs = [];
  const patch = ok(await f.run(['log', '-p', ...args], {
    execute({ argv, cwd, env }) {
      assert.equal(path.relative(f.root, cwd), '');
      const { status, signal, stdout, error } = spawnSync('git', argv, { cwd, env, windowsHide: true });
      if (error) throw error;
      if (argv.includes('log')) logs.push({ argv, stdout });
      return { status, signal, stdout, overflow: false, error: null };
    },
  }), warning(['log', '-p'], count)).toString();
  assert.equal(logs.length, 2);
  return { patch, logs };
}

test('should show only the older safe change when a selected merge hides first-parent history (A15 merge)', async t => {
  const f = checkout(t, { 'src/safe.txt': 'before\n', [policyPath]: { ...policy, patterns: [root('src/*.protected')] } });
  f.write('src/safe.txt', 'after\n');
  const safe = save(f, 'safe change');
  f.write('src/hidden.protected', 'hidden-marker\n');
  save(f, 'private addition');
  fs.unlinkSync(f.at('src/hidden.protected'));
  const first = save(f, 'private removal');
  f.git('checkout', '-qb', 'side', safe);
  f.write('src/current.protected', 'current-marker\n');
  const second = save(f, 'private side');
  f.git('checkout', '-q', '--detach', first);
  f.git('merge', '--no-ff', '-qm', 'merged', second);
  const head = f.git('rev-parse', 'HEAD');
  assert.equal(f.git('rev-list', '-1', '--parents', head), [head, first, second].join(' '));
  assert.equal(f.git('rev-parse', 'HEAD^{tree}'), f.git('rev-parse', second + '^{tree}'));
  const range = f.head + '..' + head;
  const { patch, logs: [inventory, content] } = await history(f, 2, '-n1', range, '--', 'src');
  assert.deepEqual(inventory.argv.slice(-5), ['--diff-merges=separate', '--full-history', range, '--', ':(literal)src']);
  assert.ok(!inventory.argv.some(a => a.startsWith('--max-count')));
  assert.deepEqual([...new Set(inventory.stdout.toString().split('\0').filter(Boolean))].sort(),
    ['src/current.protected', 'src/hidden.protected', 'src/safe.txt']);
  assert.deepEqual(content.argv.slice(-6), ['--max-count=1', range, '--', ':(literal)src',
    ':(exclude,literal)src/current.protected', ':(exclude,literal)src/hidden.protected']);
  assert.ok(patch.startsWith('commit ' + safe + '\n'), patch);
  assert.match(patch, /-before\n\+after\n/);
  assert.doesNotMatch(patch, /private |\.protected|hidden-marker|current-marker/);
});

test('should hide earlier protected bytes when log.follow is enabled across a rename (A15 rename)', async t => {
  const f = checkout(t, { 'hidden/original': 'protected-marker\n' });
  f.write('hidden/original', 'public-only\n');
  save(f, 'private revision');
  f.git('mv', 'hidden/original', 'published');
  save(f, 'publish');
  f.git('config', 'log.follow', 'true');
  const { patch, logs } = await history(f, 0, 'HEAD', '--', 'published');
  // Some Git versions also suppress following with --no-renames. Pin the independent config override.
  for (const { argv } of logs) assert.ok(argv.includes('log.follow=false'));
  assert.match(patch, /\+public-only/);
  assert.doesNotMatch(patch, /protected-marker|hidden\/original|private revision/);
});

test('should use full history when counting a path across merge parents (R43/C4/history)', async t => {
  const f = fixture(t, {}, { git: false });
  const s = simulate(f, { inventory: 'safe\0hidden/x\0private/y\0hidden/x\0' });
  for (const args of [['log', '-n1', 'a..b'], ['show', 'HEAD']]) {
    ok(await s.run(args), warning(args, 2));
    const inv = s.calls.at(-2).op;
    for (const flag of args[0] === 'log' ? ['--full-history', '--diff-merges=separate'] : ['--root', '-m'])
      assert.ok(inv.includes(flag));
    assert.ok(!inv.includes('--max-count=1'));
    assert.deepEqual(s.calls.at(-1).op.slice(-2), [':(exclude,literal)hidden/x', ':(exclude,literal)private/y']);
  }
});

test('should honor installed additions when a reviewed commit has a different policy (R47/C4/project-policy)', async t => {
  const f = checkout(t, { 'extra/item': 'old\n', safe: 'old\n' });
  f.write('extra/item', 'excluded\n');
  f.write('safe', 'included\n');
  save(f);
  f.write(policyPath, { ...policy, projectPatterns: [root('extra/**')] });
  for (const args of [['ls', 'HEAD'], ['grep', 'HEAD', 'cluded'], ['diff', 'HEAD~..HEAD'], ['show', 'HEAD'], ['log', '-p', 'HEAD']]) {
    const text = ok(await f.run([...args, '--', 'safe', 'extra']), warning(args, 1)).toString();
    assert.match(text, /safe/);
    assert.doesNotMatch(text, /extra\/item|excluded/);
  }
  const s = simulate(f);
  const session = await createGitSession(s.deps);
  assert.equal(session.sourceSchema, 2);
  assert.ok(Object.isFrozen(session.policy.projectPatterns[0]));
  await executeGitSafe(parseGitSafeArgs(['head']), session);
  assert.deepEqual(s.reads, [f.at(policyPath)]);
});

for (const format of ['sha1', 'sha256']) {
  test(`should frame ERE matches and diagnose invalid patterns when searching ${format} (R42/C4/grep R42/C16/grep)`, async t => {
    const f = checkout(t, { x: 'a|b\nonly-b\n-needle\n--\ntransfer(\n', bin: 'a\0b', 'hidden/x': 'a|b' }, format);
    f.git('config', 'grep.patternType', 'basic');
    f.git('config', 'grep.column', 'true');
    const grep = pattern => f.run(['grep', 'HEAD', pattern, '--', 'x', 'bin', 'hidden']);
    for (const [pattern, numbers] of [['a|b', [1, 2, 5]], ['a\\|b', [1]], ['-needle', [3]], ['--', [4]],
      ['transfer\\(', [5]], ['absent', []], ['', [1, 2, 3, 4, 5]]]) {
      const lines = f.get('x').split('\n');
      const expected = numbers.map(n => `${f.head}:x\0${n}\0${lines[n - 1]}\n`).join('');
      assert.equal(ok(await grep(pattern)).toString(), expected);
    }
    fails(await grep('transfer('), 'GIT_SAFE_PATTERN');
    assert.equal(ok(await f.run(['grep', 'HEAD', '(', '--', 'hidden'])).length, 0);
  });
}

test('should diagnose an ERE only when both grep calls return empty status 128 (R42/C16/grep)', async t => {
  const f = fixture(t, {}, { git: false });
  for (const length of [40, 64]) {
    const commit = 'c'.repeat(length);
    const empty = createHash(length === 40 ? 'sha1' : 'sha256').update('tree 0\0').digest('hex');
    const invalid = reply('', { status: 128 });
    const failures = [reply(), reply('partial', { status: 128 }), reply('', { status: 1 }), reply('', { status: 2 }),
      reply('', { status: null, signal: 'SIGTERM' }), reply('', { status: null, error: 'ENOENT' }),
      reply('', { status: null, overflow: true }), {}, null];
    for (const probe of [invalid, ...failures]) {
      const responses = [invalid, probe];
      const s = simulate(f, { resolve: commit + '\n', content: () => responses.shift() });
      fails(await s.run(['grep', 'HEAD', '(', '--', 'safe']), probe === invalid ? 'GIT_SAFE_PATTERN' : 'GIT_SAFE_GIT');
      assert.deepEqual(s.kinds(), ['version', 'root', 'resolve', 'ls-tree', 'content', 'content']);
      assert.deepEqual(s.calls.at(-1).op.slice(-5), ['-z', '-e', '(', empty, '--']);
    }
  }
  for (const [status, bytes] of [[1, ''], [1, 'partial'], [2, ''], [128, 'partial']]) {
    const s = simulate(f, { content: reply(bytes, { status }) });
    const result = await s.run(['grep', 'HEAD', 'x']);
    if (status === 1 && !bytes) assert.equal(ok(result).length, 0);
    else fails(result, 'GIT_SAFE_GIT');
    assert.equal(s.calls.length, 5);
  }
});

test('should resolve once per spelling when freezing revision ranges (R76/C4/revisions R90/C5/identity)', async t => {
  const f = fixture(t, {}, { git: false });
  for (const args of [['diff', 'base...tip'], ['log', 'base..tip'], committed, review]) {
    const [a, b, m] = ['a', 'b', 'c'].map(c => c.repeat(40));
    const ids = [a, b];
    const s = simulate(f, { resolve: () => reply(ids.shift() + '\n'), 'merge-base': m + '\n' });
    const text = ok(await s.run(args)).toString();
    const local = args === review;
    const resolves = s.calls.filter(c => c.kind === 'resolve');
    assert.equal(resolves.length, local ? 1 : 2);
    for (const { op } of resolves) {
      assert.deepEqual(op.slice(0, 4), ['rev-parse', '--verify', '--quiet', '--end-of-options']);
      assert.match(op.at(-1), /\^\{commit\}$/);
    }
    if (local || args === committed) assert.equal(text, header(local ? 'local-worktree' : 'committed-head', a, local ? a : b, m) + 'visible\n');
    const op = s.calls.at(-1).op;
    assert.ok(op.includes(args[0] === 'log' ? a + '..' + b : m));
    if (args[0] !== 'log' && !local) assert.ok(op.includes(b));
    assert.ok(!op.includes('HEAD') && !op.includes('tip'));
  }
  const s = simulate(f);
  assert.equal(ok(await s.run(['log', '-n0', 'x..x'])).length, 0);
  assert.deepEqual(s.kinds(), ['version', 'root', 'resolve']);
});

test('should strip injected Git settings when retaining trusted configuration (R76/C4/isolation)', async t => {
  const f = fixture(t, {}, { git: false });
  const keep = { GIT_CONFIG_GLOBAL: f.env.GIT_CONFIG_GLOBAL, GIT_CONFIG_NOSYSTEM: '1', HOME: f.home };
  const remove = ['Git_Dir', 'git_config_count', 'GIT_CONFIG_KEY_0', 'git_config_value_0', 'GIT_CONFIG_PARAMETERS',
    'GIT_EXTERNAL_DIFF', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_LITERAL_PATHSPECS', 'GIT_ICASE_PATHSPECS', 'GIT_OBJECT_DIRECTORY'];
  const env = Object.freeze({ ...keep, ...Object.fromEntries(remove.map(k => [k, 'bad'])) });
  const clean = { ...keep, GIT_PAGER: 'cat', PAGER: 'cat', GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0', GIT_NO_REPLACE_OBJECTS: '1' };
  assert.deepEqual(sanitizeGitEnvironment(env), clean);
  for (const args of [['show', 'HEAD'], ['diff', 'x..y'], ['log', '-p', 'HEAD'], committed, review]) {
    const s = simulate(f);
    ok(await s.run(args, { env }));
    for (const call of s.calls) {
      assert.deepEqual(call.env, clean);
      assert.equal(call.argv[0], '--no-pager');
      assert.ok(call.argv.includes('core.fsmonitor=false'));
      assert.equal(call.cwd, f.root);
    }
    for (const flag of ['--no-textconv', '--no-ext-diff', '--no-renames', '--no-color'])
      assert.ok(s.calls.at(-1).op.includes(flag));
  }
});

test('should return only the checkout ID when HEAD is detached or dirty (R76/C17/head)', async t => {
  const f = checkout(t, { safe: 'old' });
  f.git('checkout', '-q', '--detach');
  f.write('safe', 'dirty');
  const r = f.node([cli, 'head']);
  success(r);
  assert.equal(r.stdout, f.head + '\n');
  assert.equal(r.stderr, '');
  for (const length of [40, 64]) {
    const id = 'b'.repeat(length);
    const s = simulate(f, { resolve: id + '\r\n' });
    assert.equal(ok(await s.run(['head'])).toString(), id + '\n');
    assert.deepEqual(s.kinds(), ['version', 'root', 'resolve']);
    assert.equal(s.calls.at(-1).op.at(-1), 'HEAD^{commit}');
  }
  for (const bad of [oid, oid + ' \n', oid + '\n\n', 'A'.repeat(40) + '\n', 'a'.repeat(63) + '\n'])
    fails(await simulate(f, { resolve: bad }).run(['head']), 'GIT_SAFE_RECORD');
});

test('should report ownership only when root discovery has consistent evidence (R76/C17/ownership)', async t => {
  const f = checkout(t);
  const owner = { status: 128, dubiousOwnership: true };
  for (const args of [['head'], review]) {
    for (const [extra, code] of [[{}, 'GIT_SAFE_REPOSITORY'], [{ dubiousOwnership: false }, 'GIT_SAFE_REPOSITORY'],
      [owner, 'GIT_SAFE_OWNERSHIP'], [{ ...owner, status: 1 }, 'GIT_SAFE_GIT'], [{ ...owner, stdout: Buffer.from('x') }, 'GIT_SAFE_GIT'],
      [{ dubiousOwnership: 1 }, 'GIT_SAFE_GIT']]) {
      const s = simulate(f, { root: reply('', { status: 128, ...extra }) });
      fails(await s.run(args), code);
      assert.deepEqual(s.reads, []);
      assert.deepEqual(s.kinds(), ['version', 'root']);
    }
    const env = { ...f.env, GIT_TEST_ASSUME_DIFFERENT_OWNER: '1', LC_ALL: 'C', GIT_CONFIG_COUNT: '1',
      GIT_CONFIG_KEY_0: 'safe.directory', GIT_CONFIG_VALUE_0: '*' };
    const denied = await f.run(args, { env });
    fails(denied, 'GIT_SAFE_OWNERSHIP');
    assert.match(denied.stderr, /safe\.directory/);
    assert.ok(!denied.stderr.includes(f.root));
  }
  f.git('config', '--global', '--add', 'safe.directory', f.root.replaceAll('\\', '/'));
  ok(await f.run(['head'], { env: { ...f.env, GIT_TEST_ASSUME_DIFFERENT_OWNER: '1', LC_ALL: 'C' } }));
});

test('should return no partial blob when size exceeds one MiB (R76/C4/limits R41/C16/cat P4)', async t => {
  const bytes = Buffer.alloc(limit, 97);
  const f = checkout(t, { exact: bytes, over: Buffer.alloc(limit + 1, 98) });
  assert.deepEqual(ok(await f.run(['cat', 'HEAD', '--', 'exact'])), bytes);
  const result = await f.run(['cat', 'HEAD', '--', 'over']);
  fails(result, 'GIT_SAFE_LIMIT');
  assert.match(result.stderr, /1048576 bytes.*smaller file.*No partial result/);
});

test('should enforce the full byte bound when output includes framing (R76/C4/limits R76/C4/narrowing)', async t => {
  const f = fixture(t, {}, { git: false });
  for (const args of [['diff', 'a..b'], ['log', 'a'], ['show', 'a'], ['grep', 'a', 'x'], ['ls', 'a']]) {
    for (const size of [limit - 1, limit, limit + 1]) {
      const ls = args[0] === 'ls';
      const expected = Buffer.from('x'.repeat(size - Number(ls)) + (ls ? '\0' : ''));
      const s = simulate(f, ls ? { 'ls-tree': tree('x'.repeat(size - 1)) } : { content: expected });
      const result = await s.run(args);
      if (size <= limit) assert.deepEqual(ok(result), expected);
      else {
        fails(result, 'GIT_SAFE_LIMIT');
        assert.match(result.stderr, /Narrow with -- <paths>.*No partial result.*not complete/);
      }
      if (!ls) assert.equal(s.calls.at(-1).limit, limit);
    }
  }
});

test('should omit unrelated exclusions when narrowing a large inventory (R76/C4/narrowing R100/C5/narrowing)', async t => {
  const f = fixture(t, {}, { git: false });
  const files = ['safe', ...Array.from({ length: 600 }, (_, i) => 'hidden/file-' + i)];
  for (const args of [['grep', 'HEAD', 'x'], committed, review]) {
    const s = simulate(f, { 'ls-tree': files.map(n => tree(n)).join(''), inventory: files.join('\0') + '\0' });
    fails(await s.run(args), 'GIT_SAFE_ARG_LIMIT');
    assert.ok(!s.kinds().includes('content'));
    ok(await s.run([...args, '--', 'safe']));
    assert.ok(s.calls.at(-1).op.includes(':(literal)safe'));
    assert.ok(!s.calls.at(-1).op.some(v => v.includes('hidden/')));
  }
});

test('should stop before spawning when Git arguments exceed 24000 units (R76/C4/arguments R76/C5/arguments)', async t => {
  const s = simulate(fixture(t, {}, { git: false }));
  const session = await createGitSession(s.deps);
  const prefix = s.calls[0].argv.slice(0, -1);
  const available = 24000 - prefix.reduce((n, a) => n + 2 * a.length + 3, 0);
  for (const excess of [0, 1]) {
    const count = (available + excess) % 2 ? 1 : 2;
    const args = ['x'.repeat((available + excess - count * 3) / 2), ...Array(count - 1).fill('')];
    const before = s.calls.length;
    if (excess) await assert.rejects(session.git(args), { code: 'GIT_SAFE_ARG_LIMIT' });
    else await session.git(args);
    assert.equal(s.calls.length, before + 1 - excess);
  }
});

for (const args of [['show', 'HEAD'], review, committed]) {
  const mode = args === review ? 'local' : args === committed ? 'committed' : 'show';
  test(`should fail closed when ${mode} dependencies fail (R76/C4/failures R76/C5/failures)`, async t => {
    const f = fixture(t, {}, { git: false });
    for (const [key, value, code] of [
      ['version', 'git version 2.30.9\n', 'VERSION'], ['version', 'unknown\n', 'VERSION'],
      ['root', 'relative\n', 'REPOSITORY'], ['root', f.root + '\nextra\n', 'REPOSITORY'],
      ['resolve', reply('', { status: 1 }), 'REVISION'], ['resolve', 'abc\n', 'RECORD'],
      ['content', reply('fixture', { status: 1 }), 'GIT'], ['content', reply('', { status: null, error: 'E2BIG' }), 'ARG_LIMIT'],
      ['content', reply('', { status: null, signal: 'SIGKILL' }), 'GIT'], ['content', null, 'GIT'],
      ['content', () => { throw Error('fixture'); }, 'GIT'], ['content', async () => { throw Error('fixture'); }, 'GIT'],
      ['content', reply('', { overflow: true, status: null }), 'LIMIT'], ['content', Buffer.alloc(limit + 1), 'LIMIT'],
      ...(args === review ? [['ls-tree', 'bad\0', 'RECORD'], ['cached', index('safe') + 'bad\0', 'RECORD'], ['others', 'foo//\0', 'RECORD']]
        : [['inventory', 'safe\0../escape\0', 'RECORD'], ['inventory', 'partial', 'RECORD'], ['inventory', Buffer.from([255, 0]), 'RECORD']]),
      ...(args[0] === 'show' ? [] : [['merge-base', 'bad\n', 'RECORD'], ['merge-base', reply('', { status: 1 }), 'GIT']]),
    ]) {
      const s = simulate(f, { [key]: value });
      const result = await s.run(args);
      fails(result, 'GIT_SAFE_' + code);
      assert.equal(s.calls.at(-1).kind, key);
      assert.doesNotMatch(result.stderr, /fixture/);
    }
    for (const [readFile, code] of [[() => Buffer.from('{'), 'POLICY_JSON'], [() => Buffer.from([255]), 'POLICY_JSON'],
      [() => Buffer.from('{"schema":1,"patterns":[{"glob":"caf\u00e9/**"}]}', 'latin1'), 'POLICY_JSON'],
      [() => null, 'GIT_SAFE_POLICY_IO'], [() => { throw Error('fixture'); }, 'GIT_SAFE_POLICY_IO']]) {
      const s = simulate(f);
      fails(await s.run(args, { readFile }), code);
      assert.deepEqual(s.kinds(), ['version', 'root']);
    }
    for (const deps of [{ extra: true }, { execute: 1 }, { cwd: '.' }, { env: { KEY: 1 } }, { fs: {} }]) {
      const s = simulate(f);
      fails(await s.run(args, deps), 'GIT_SAFE_INPUT');
      assert.equal(s.calls.length, 0);
    }
  });
}

test('should use the installed policy schema when running the shipped reader (R78/C4/reader-unit)', t => {
  const f = checkout(t, { safe: 'visible', 'private/file': 'synthetic' });
  for (const spec of [{ schema: 1, patterns: [{ glob: 'private/**' }] }, policy, { schema: 2, patterns: [], projectPatterns: [] }]) {
    f.write(policyPath, spec);
    const cat = p => f.node([cli, 'cat', 'HEAD', '--', p]);
    const r = cat('safe');
    success(r);
    assert.equal(r.stdout, 'visible');
    const candidate = cat('private/file');
    if (spec.patterns.length) {
      refused(candidate, 2);
      assert.equal(candidate.stdout, '');
      assert.match(candidate.stderr, /GIT_SAFE_SECRET/);
    } else {
      success(candidate);
      assert.equal(candidate.stdout, 'synthetic');
    }
  }
  f.write(policyPath, { ...policy, schema: 3 });
  const r = f.node([cli, 'cat', 'missing', '--', 'safe']);
  refused(r, 2);
  assert.match(r.stderr, /POLICY_SCHEMA/);
});

test('should install the complete reader before policy when migrating a prior project (R78/C4/reader-unit)', t => {
  const f = started(t, { [policyPath]: prior, [manifestPath]: manifest({ [policyPath]: full(prior) }) });
  draftTools(f);
  success(merge(f));
  success(f.commit(success(f.prepare()).planSha256));
  const order = staged(f, 'journal.json').entries.map(e => e.target);
  assert.deepEqual(units.map(u => u.target), ['security-policy', 'git-safe-core', 'review-diff', 'git-safe']
    .map(name => '.ai/tools/' + name + '.mjs'));
  assert.deepEqual(order.filter(p => p in runtime), units.map(u => u.target));
  for (const { target, policySchemas } of units) {
    assert.deepEqual(policySchemas, [1, 2]);
    assert.ok(order.indexOf(target) < order.indexOf(policyPath));
    assert.equal(f.get(target).replaceAll('\r\n', '\n'), runtime[target].replaceAll('\r\n', '\n'));
  }
  assert.equal(JSON.parse(f.get(policyPath)).schema, 1);
});

test('should reject missing or modified readers when a runtime target is staged (R80/C4/runtime-targets)', t => {
  const f = started(t);
  f.draft('TODO.md', 'unrelated\n');
  success(f.diff());
  for (const [target, text] of Object.entries(runtime)) f.draft(target, text);
  for (const target of [cli, '.ai/tools/git-safe-core.mjs', '.ai/tools/security-policy.mjs', '.ai/tools/review-diff.mjs']) {
    const file = runFile(f, 'drafts/' + target);
    fs.unlinkSync(file);
    rejected(f.prepare(), 'TOOL_UNIT_UNREVIEWED', target);
    f.draft(target, runtime[target] + '// changed\n');
    refused(f.diff(), 3, 'TOOL_UNIT_UNREVIEWED');
    rejected(f.prepare(), 'TOOL_UNIT_UNREVIEWED', target);
    f.draft(target, '\uFEFF' + runtime[target].replace(/\r?\n/g, '\r\n'));
  }
  const hash = success(f.prepare()).planSha256;
  f.draft(cli, 'changed\n');
  refused(f.commit(hash), 4, 'APPLY_DRIFT');
  assert.equal(f.exists(cli), false);
});

test('should preserve the raw index when reviewing staged unstaged and untracked files (R65/C5/index)', async t => {
  const f = checkout(t, { tracked: 'base\n', deleted: 'old\n', restored: 'old\n', 'hidden/item': 'old\n' });
  f.write('tracked', 'staged\n');
  f.write('created', 'new\n');
  f.git('add', 'tracked', 'created');
  f.git('rm', '--cached', '-q', 'restored');
  f.write('tracked', 'worktree\n');
  fs.unlinkSync(f.at('deleted'));
  f.write('hidden/item', 'excluded\n');
  f.write('private/new', 'excluded\n');
  f.write('untracked', 'last\n');
  f.write('also-new', 'first\n');
  const before = fs.readFileSync(f.at('.git/index'));
  const patch = ok(await f.run(review)).toString();
  assert.ok(patch.startsWith(header('local-worktree', f.head, f.head, f.head, 2)));
  for (const line of ['+worktree', '+new', '-old', '+old', '+first', '+last']) assert.ok(patch.includes(line), line);
  assert.ok(patch.indexOf('+first') < patch.indexOf('+last'));
  assert.doesNotMatch(patch, /excluded|private\/|hidden\/|\+staged/);
  fails(await f.run([...review, '--', 'hidden/item']), 'GIT_SAFE_SECRET');
  assert.deepEqual(fs.readFileSync(f.at('.git/index')), before);
  assert.equal(f.exists('.ai/.run'), false);
});

test('should convert only safe paths for patches when a clean filter records input (A6.2)', async t => {
  const f = checkout(t, { 'src/tracked': 'old\n', 'hidden/item': 'old\n', 'private/item': 'old\n' });
  f.write('../record.cjs', [
    "const fs = require('node:fs');",
    "fs.appendFileSync('../converted', process.argv[2] + '\\n');",
    'process.stdin.pipe(process.stdout);',
  ].join('\n'));
  f.git('config', 'filter.sentinel.clean', 'node ../record.cjs %f');
  f.git('config', 'filter.sentinel.required', 'true');
  f.write('.git/info/attributes', '* filter=sentinel\n');
  f.write('src/tracked', 'safe change\n');
  f.write('hidden/item', 'excluded one\n');
  f.write('private/item', 'excluded two\n');
  f.write('src/untracked', 'raw addition\n');
  const before = fs.readFileSync(f.at('.git/index'));
  const patch = ok(await f.run([...review, '--', 'src', 'hidden', 'private'], observeFilters(f))).toString();
  assert.deepEqual(fs.readFileSync(f.at('.git/index')), before);
  assert.ok(patch.startsWith(header('local-worktree', f.head, f.head, f.head, 2)));
  assert.deepEqual([...new Set(f.conversions.patch)], ['src/tracked']);
  assert.match(patch, /\+safe change/);
  assert.match(patch, /\+raw addition/);
  assert.doesNotMatch(patch, /excluded|hidden\/|private\//);
});

test('should include only selected safe changes when an index has conflicts (R65/C5/local)', async t => {
  const f = fixture(t, {}, { git: false });
  const s = simulate(f, { cached: index('conflict', 1) + index('conflict', 2) + index('hidden/name', 3) });
  fails(await s.run(review), 'REVIEW_UNMERGED');
  assert.ok(!s.kinds().includes('content'));
  assert.equal(ok(await s.run([...review, '--', 'safe'])).toString(), localHeader + 'visible\n');
  const filtered = simulate(f, { 'ls-tree': tree('private/a'), cached: index('hidden/b', 1) + index(out, 2) + index('safe') });
  ok(await filtered.run(review));
  assert.deepEqual(filtered.calls.at(-1).op.slice(-5), ['.ai/.run/.gitignore', '.ai/.run/review', out, 'hidden/b', 'private/a']
    .map(p => ':(exclude,literal)' + p));
  fails(await simulate(f, { cached: index('dup') + index('dup') }).run(review), 'GIT_SAFE_RECORD');
});

test('should report copied bytes when an unrelated filename is allowed (R66/C5/limits-documentation)', async t => {
  const f = checkout(t);
  f.write('private/foo', 'synthetic-marker\n');
  f.write('public.txt', 'synthetic-marker\n');
  const patch = ok(await f.run(review)).toString();
  assert.equal(patch.match(/synthetic-marker/g).length, 1);
  assert.match(patch, /public\.txt/);
  assert.doesNotMatch(patch, /private\/foo/);
});

test('should compare the merge base to the pinned head when branches diverge (R90/C5/committed)', async t => {
  const f = checkout(t, { safe: 'ancestor\n' });
  f.git('checkout', '-qb', 'tip');
  f.write('safe', 'topic\n');
  f.write('private/change', 'excluded\n');
  f.write(out, 'past review\n');
  const tip = save(f);
  f.git('checkout', '-q', 'main');
  f.write('safe', 'main-side\n');
  const base = save(f);
  f.write('safe', 'dirty\n');
  f.write('other', 'untracked\n');
  const patch = ok(await f.run(committed)).toString();
  assert.ok(patch.startsWith(header('committed-head', base, tip, f.head, 1)));
  assert.match(patch, /-ancestor\n\+topic\n/);
  assert.doesNotMatch(patch, /main-side|dirty|untracked|excluded|past review/);
  assert.equal(f.exists('.ai/.run'), false);
});

test('should refuse untracked aliases and changed identities when reading a candidate (R91/C5/inputs)', async t => {
  const f = fixture(t, { file: 'data' }, { git: false });
  const s = simulate(f, { others: 'file\0', 'ls-tree': '' });
  const realpathSync = to => p => p === f.root ? p : f.at(to);
  const bad = () => { throw Error('untrusted'); };
  for (const [patch, code] of [
    [{ realpathSync: realpathSync('private/item') }, 'GIT_SAFE_SECRET'],
    [{ realpathSync: realpathSync('../escape') }, 'REVIEW_PATH'],
    [{ fstatSync: fd => Object.assign(fs.fstatSync(fd), { ino: 0, dev: 0 }) }, 'REVIEW_PATH'],
    [{ fstatSync: fd => Object.assign(fs.fstatSync(fd), { dev: null }) }, 'REVIEW_IO'],
    ...['openSync', 'lstatSync', 'realpathSync', 'fstatSync', 'readFileSync'].map(k => [{ [k]: bad }, 'REVIEW_IO']),
  ]) {
    let reads = 0;
    const result = await s.run(review, { fs: disk({ readFileSync() { reads++; }, ...patch }) });
    fails(result, code);
    assert.equal(reads, 0);
    assert.doesNotMatch(result.stderr, /untrusted/);
  }
  const marker = simulate(f, { others: 'repo/\0later\0', 'ls-tree': '' });
  fails(await marker.run([...review, '--', 'repo']), 'REVIEW_TYPE');
  assert.equal(ok(await marker.run([...review, '--', 'other'])).toString(), localHeader);
});

test('should bound the binary probe when a large untracked file contains a NUL (R91/C5/inputs R100/C5/limits)', async t => {
  const f = fixture(t, {}, { git: false });
  const s = simulate(f, { others: 'large\0', 'ls-tree': '' });
  for (const offset of [7999, 8000, -1]) {
    const data = Buffer.alloc(limit + 1, 97);
    if (offset >= 0) data[offset] = 0;
    f.write('large', data);
    let bytes = 0, whole = 0;
    const io = disk({ readFileSync() { whole++; } });
    Object.defineProperty(io, 'readSync', { value(...args) {
      const n = fs.readSync(...args);
      bytes += n;
      return n;
    } });
    const r = await s.run(review, { fs: io });
    if (offset === 7999) assert.match(ok(r).toString(), /Binary files \/dev\/null and b\/large differ/);
    else fails(r, 'GIT_SAFE_LIMIT');
    assert.equal(bytes, 8000);
    assert.equal(whole, 0);
  }
});

for (const p of ['.ai', '.ai/.run', '.ai/.run/review', out, ignore]) {
  test(`should refuse publication when ${p} is linked (R91/C5/links)`, async t => {
    const f = fixture(t, {}, { git: false });
    linkDir(f.home, f.at(p));
    const before = fs.readdirSync(f.home);
    fails(await simulate(f).run([...review, '--out', out]), 'REVIEW_PATH');
    assert.deepEqual(fs.readdirSync(f.home), before);
  });
}

test('should refuse linked candidates when they point inside or outside the checkout (R91/C5/links)', async t => {
  const f = fixture(t, { 'real/file': 'text' }, { git: false });
  linkDir(f.at('real'), f.at('inner'));
  linkDir(f.home, f.at('outer'));
  for (const name of ['inner/file', 'outer/file', 'outer'])
    fails(await simulate(f, { others: name + '\0' }).run(review), 'REVIEW_PATH');
});

test('should publish exclusively under the root when invoked from a subdirectory (R91/C5/publication R92/C5/stdout)', async t => {
  const f = checkout(t, { 'dir/file': 'old\n' });
  f.write('dir/file', 'new\n');
  const opts = { cwd: f.at('dir') };
  const bytes = ok(await f.run(review, opts));
  assert.equal(f.exists('.ai/.run'), false);
  const args = [...review, '--out', out];
  assert.equal(ok(await f.run(args, opts)).toString(), out + '\n');
  assert.deepEqual(fs.readFileSync(f.at(out)), bytes);
  assert.equal(f.get(ignore), '*\n');
  fails(await f.run(args), 'REVIEW_EXISTS');
  assert.deepEqual(ok(await f.run(review)), bytes);
  f.write(ignore, 'different\n');
  fails(await f.run([...review, '--out', out + '.diff']), 'REVIEW_IGNORE');
  assert.equal(f.get(ignore), 'different\n');
  assert.deepEqual(fs.readFileSync(f.at(out)), bytes);
});

test('should never review artifacts when unignored or explicitly selected (R92/C5/stdout)', async t => {
  const f = fixture(t, {}, { git: false });
  for (const args of [review, committed]) {
    const s = simulate(f, { others: out + '\0', inventory: out + '\0', 'ls-tree': tree(ignore) });
    assert.equal(ok(await s.run(args)).toString(), args === review ? localHeader : committedHeader);
    assert.equal(f.exists('.ai/.run'), false);
    for (const p of [out, ignore, '.ai/.run/review', '.AI/.RUN/REVIEW/foo']) {
      fails(await s.run([...args, '--', p]), 'REVIEW_ARTIFACT_INPUT');
      assert.equal(s.calls.at(-1).kind, 'root');
    }
    for (const p of [out, ignore]) {
      const blocked = simulate(f, { policy: { ...policy, projectPatterns: [root(p)] } });
      fails(await blocked.run([...args, '--out', out]), 'GIT_SAFE_SECRET');
      assert.deepEqual(blocked.kinds(), ['version', 'root']);
    }
  }
});

test('should finish short writes when another process creates the ignore file (R91/C5/publication)', async t => {
  const f = fixture(t, {}, { git: false });
  const io = disk({
    openSync(p, flags, mode) {
      if (p === f.at(ignore) && flags === 'wx') f.write(ignore, '*\n');
      return fs.openSync(p, flags, mode);
    },
    writeSync(fd, bytes, offset, count) { return fs.writeSync(fd, bytes, offset, Math.min(count, 7)); },
  });
  ok(await simulate(f).run([...review, '--out', out], { fs: io }));
  assert.equal(f.get(out), localHeader + 'visible\n');
  assert.equal(f.get(ignore), '*\n');
});

for (const action of ['writeSync', 'fsyncSync', 'closeSync', 'short', 'replaced']) {
  test(`should clean up only its own file when publication fails at ${action} (R91/C5/publication)`, async t => {
    const f = fixture(t, { [ignore]: '*\n' }, { git: false });
    const method = ['short', 'replaced'].includes(action) ? 'writeSync' : action;
    const io = disk({ [method](fd) {
      if (action === 'short') return 0;
      if (action === 'closeSync') fs.closeSync(fd);
      if (action === 'replaced') {
        fs.renameSync(f.at(out), f.at(out + '.old'));
        f.write(out, 'replacement');
      }
      throw Error('fixture');
    } });
    const result = await simulate(f).run([...review, '--out', out], { fs: io });
    fails(result, action === 'replaced' ? 'REVIEW_CLEANUP' : 'REVIEW_IO');
    if (action === 'replaced') assert.equal(f.get(out), 'replacement');
    else assert.equal(f.exists(out), false);
    assert.equal(f.get(ignore), '*\n');
  });
}

test('should refuse reserved run aliases when running lifecycle commands (R92/C5/reserved)', t => {
  const f = fixture(t, { [out]: 'keep' }, { git: false });
  for (const [script, op] of [['lock', 'acquire'], ['lock', 'release'], ['apply', 'init'], ['apply', 'prepare'],
    ['apply', 'diff'], ['apply', 'commit'], ['apply', 'rollback'], ['apply', 'cleanup']]) {
    const r = f.script(script, [op, '--run-id', 'ReViEw. '], { preload: forbidReads(f, ['.ai/.run/review']) });
    refused(r, 1, 'RUN_ID_RESERVED');
    assert.equal(r.json.error, 'run id is reserved for review artifacts');
  }
  assert.equal(f.get(out), 'keep');
});

test('should preserve review artifacts when cleaning an ordinary run (R92/C5/cleanup)', t => {
  const f = started(t, { [out]: 'keep', [ignore]: '*\n', '.ai/.run/review/journal.json': { state: 'partial' } });
  for (const flags of [[], ['--confirm-manual-resolution']])
    refused(f.script('apply', ['cleanup', '--run-id', 'review', ...flags]), 1, 'RUN_ID_RESERVED');
  success(f.commit(success(f.prepare()).planSha256));
  success(f.apply('cleanup'));
  assert.equal(f.exists(f.runDir), false);
  assert.equal(f.get(out), 'keep');
  assert.equal(f.get(ignore), '*\n');
});

for (const [mode, args, prefix] of [['local', review, localHeader], ['committed', committed, committedHeader]]) {
  test(`should count the header when bounding ${mode} stdout and artifacts (R100/C5/limits)`, async t => {
    const f = fixture(t, {}, { git: false });
    for (const size of [limit - 1, limit, limit + 1]) {
      const content = Buffer.alloc(size - Buffer.byteLength(prefix), 97);
      const name = out + size + '.diff';
      const s = simulate(f, { content });
      const result = await s.run(args);
      const published = await s.run([...args, '--out', name]);
      if (size > limit) {
        for (const r of [result, published]) fails(r, 'GIT_SAFE_LIMIT');
        assert.equal(f.exists(name), false);
      } else {
        const bytes = Buffer.concat([Buffer.from(prefix), content]);
        assert.ok(ok(result).equals(bytes));
        assert.equal(ok(published).toString(), name + '\n');
        assert.deepEqual(fs.readFileSync(f.at(name)), bytes);
      }
    }
  });
}

test('should permit each smaller review when safe changes together overflow (R100/C5/narrowing)', async t => {
  const f = checkout(t, { 'a/file': 'old\n', 'b/file': 'old\n' });
  for (const dir of ['a', 'b']) f.write(dir + '/file', dir.repeat(550000) + '\n');
  f.git('checkout', '-qb', 'tip');
  save(f);
  for (const args of [['review-diff', '--base', f.head], ['review-diff', '--base', f.head, '--head', 'tip']]) {
    fails(await f.run(args), 'GIT_SAFE_LIMIT');
    for (const dir of ['a', 'b']) {
      const patch = ok(await f.run([...args, '--', dir])).toString();
      assert.ok(patch.includes('a/' + dir + '/file'));
      assert.equal(patch.match(/^diff --git /gm).length, 1);
    }
  }
});

test('should require explicit recovery when a legacy lock belongs to a reserved alias (R92/C5/reserved)', t => {
  const owner = { runId: 'REVIEW.', heartbeatAt: new Date().toISOString(), host: 'fixture' };
  const f = fixture(t, { '.ai/.setup.lock/owner.json': owner, [out]: 'keep' });
  const lock = (...args) => f.script('lock', args);
  assert.deepEqual(success(lock('status')).owner, owner);
  for (const flags of [[], ['--confirm-run-id', owner.runId], ['--confirm-unknown-owner', '--confirm-run-id', owner.runId]])
    refused(lock('break', ...flags), 1, 'RUN_ID_RESERVED');
  assert.equal(success(lock('break', '--confirm-unknown-owner')).broken, true);
  assert.equal(f.exists('.ai/.setup.lock'), false);
  assert.equal(f.get(out), 'keep');
});

test('should refuse a rehashed plan when its draft contains an unreviewed reader (R80/C4/runtime-targets)', t => {
  const f = started(t);
  for (const [target, text] of Object.entries(runtime)) f.draft(target, text);
  success(f.prepare());
  const changed = runtime[cli] + '// local changes\n';
  f.draft(cli, changed);
  const hash = rewritePlan(f, plan => {
    plan.ops.find(o => o.target === cli).sourceSha256 = sha(changed);
  });
  for (const r of [f.diff(), f.commit(hash)]) refused(r, 3, 'TOOL_UNIT_UNREVIEWED');
  assert.equal(f.exists(cli), false);
  assert.equal(f.exists(manifestPath), false);
});

test('should reject unsupported input when validating Git commands and option boundaries (R76/C4/arguments)', () => {
  for (const input of [null, {}, ['cat', 1], Array(1)]) assert.throws(() => parseGitSafeArgs(input), { code: 'GIT_SAFE_INPUT' });
  for (const input of [[], ['status'], ['review-diff']]) assert.throws(() => parseGitSafeArgs(input), { code: 'GIT_SAFE_COMMAND' });
  for (const bad of ['-n01', '-n2147483648', '-n-1', '-n', '--max-count=', '--all', '--format=raw', '--follow'])
    assert.throws(() => parseGitSafeArgs(['log', 'HEAD', bad]), { code: 'GIT_SAFE_ARGUMENT' });
  assert.equal(parseGitSafeArgs(['log', '-n2147483647', 'HEAD']).maxCount, 2147483647);
  for (const args of [['diff', 'a..b', '--stat', '--name-only'], ['show', 'a', '--stat', '--stat'],
    ['log', '-p', '-p', 'a'], ['log', '-n1', '--max-count=2', 'a'], ['log', '--oneline', '--oneline', 'a'],
    ['diff', 'a....b'], ['show', 'a/'], ['ls', 'a//b'], ['log', 'HEAD@{1}'], ['show', 'HEAD~01']])
    assert.throws(() => parseGitSafeArgs(args), { code: 'GIT_SAFE_ARGUMENT' });
});

test('should prevent external diff and text conversion when executable drivers are configured (R76/C4/isolation)', async t => {
  const f = checkout(t, { '.gitattributes': '*.txt diff=fixture\n', 'file.txt': 'old\n' });
  f.write('file.txt', 'new\n');
  save(f);
  f.write('driver.cjs', "require('fs').writeFileSync('executed', 'unexpected');");
  for (const key of ['diff.fixture.command', 'diff.fixture.textconv', 'diff.external']) f.git('config', key, 'node driver.cjs');
  for (const args of [['diff', 'HEAD~..HEAD'], ['log', '-p', 'HEAD'], ['show', 'HEAD'], ['grep', 'HEAD', 'new']]) {
    assert.match(ok(await f.run([...args, '--', 'file.txt'])).toString(), /new/);
    assert.equal(f.exists('executed'), false);
  }
});

test('should refuse aggregate overflow when each individual patch fits (R100/C5/limits)', async t => {
  const f = fixture(t, { fresh: 'x'.repeat(550000) }, { git: false });
  const s = simulate(f, { others: 'fresh\0', content: Buffer.alloc(550000, 97) });
  fails(await s.run(review), 'GIT_SAFE_LIMIT');
  fails(await s.run([...review, '--out', out]), 'GIT_SAFE_LIMIT');
  assert.equal(f.exists('.ai/.run'), false);
  for (const name of ['fresh', 'safe']) {
    const bytes = ok(await s.run([...review, '--', name]));
    assert.ok(bytes.length > 550000 && bytes.length <= limit);
  }
});

test('should identify the supported syntax when rejecting options before Git (R76/C4/arguments R42/C16/grep)', async t => {
  const s = simulate(fixture(t, {}, { git: false }));
  for (const [command, form] of [
    ['diff', 'diff <A>..<B>|<A>...<B> [--stat|--name-status|--name-only] [-- <paths>]'],
    ['log', 'log [-p] [--oneline] [-n<k>|--max-count=<k>] <rev>|<A>..<B>|<A>...<B> [-- <paths>]'],
    ['show', 'show <commit> [--stat|--name-status] [-- <paths>]'],
    ['ls', 'ls <commit> [-- <paths>]'], ['head', 'head'],
    ['cat', 'cat <commit> -- <path>; one path per call'],
    ['grep', 'grep <commit> <pattern> [-- <paths>]; pattern uses extended regular expressions (ERE)'],
    ['review-diff', 'review-diff --base <ref> [--head <ref>] [--out <file>] [-- <paths>...]'],
  ]) {
    const r = await s.run([command, '--help']);
    fails(r, 'GIT_SAFE_ARGUMENT');
    assert.equal(r.stderr, `git-safe: GIT_SAFE_ARGUMENT: unsupported arguments; supported: ${form}\n`);
  }
  assert.deepEqual(s.calls, []);
  assert.deepEqual(s.reads, []);
});

test('should fail closed when the review helper alone is unavailable (R76/C5/failures)', t => {
  const f = checkout(t);
  fs.unlinkSync(f.at('.ai/tools/review-diff.mjs'));
  const r = f.node([cli, ...review]);
  refused(r, 2);
  assert.equal(r.stdout, '');
  assert.equal(r.stderr, 'git-safe: GIT_SAFE_INTERNAL: internal failure; no result was emitted\n');
  const head = f.node([cli, 'head']);
  success(head);
  assert.equal(head.stdout, f.head + '\n');
});

// Drive the shared session without creating any environment files, even in the sandbox.
for (const [label, installed] of [
  ['legacy', { schema: 1, patterns: [{ glob: '**/.env' }] }],
  ['empty', { schema: 2, patterns: [], projectPatterns: [] }],
  ['narrow', { schema: 2, patterns: [root('.env')], projectPatterns: [root('private/**')] }],
]) {
  for (const file of ['.env', 'pkg/.EnVrc', 'sub/.ENV.example', 'pkg/.env::$DATA']) {
    for (const args of [['cat', 'HEAD', '--', file], ['ls', 'HEAD'], ['grep', 'HEAD', 'x'],
      ['log', '-p', 'HEAD'], ['show', 'HEAD'], ['diff', 'a..b'], review, committed]) {
      test(`should hide ${file} when ${args.join(' ')} uses ${label} policy (M11)`, async t => {
        const f = fixture(t, {}, { git: false });
        const s = simulate(f, { policy: installed, inventory: file + '\0', 'ls-tree': tree(file), cached: index(file) });
        const r = await s.run(args);
        if (args[0] === 'cat') fails(r, 'GIT_SAFE_SECRET');
        else assert.equal(ok(r, warning(args, 1)).toString(), args === review || args === committed ? reviewHeader(args, 1) : '');
        assert.ok(!s.kinds().includes('content'));
      });
    }
  }
  test(`should omit an untracked template without opening it when policy is ${label} (M11 local)`, async t => {
    const f = fixture(t, {}, { git: false });
    const file = 'nested/.EnV.example';
    const s = simulate(f, { policy: installed, 'ls-tree': '', others: file + '\0' });
    const v = virtual(Buffer.from('fixture_marker'), false, f.at(file));
    assert.equal(ok(await s.run(review, { fs: v.fs })).toString(), reviewHeader(review, 1));
    assert.deepEqual(v.opened, []);
    fails(await s.run([...review, '--', file]), 'GIT_SAFE_SECRET');
  });
  test(`should preserve nearby names when ls sees mixed names under ${label} policy (M11 mixed)`, async t => {
    const f = fixture(t, {}, { git: false });
    const names = ['.en', '.envdir/file.txt', 'dir/x.env', 'env/example.txt', 'pkg/.EnVrc'];
    const s = simulate(f, { policy: installed, 'ls-tree': names.map(n => tree(n)).join('') });
    assert.equal(ok(await s.run(['ls', 'HEAD'])).toString(), [names[0], names[2], names[3]].join('\0') + '\0');
  });
}

test('should install each rule exactly once when either collection covers a subset (A6.1)', async t => {
  const f = fixture(t, {}, { git: false });
  const rules = ['**/.env*', '**/.env*/**'].map(glob => ({ anchor: 'any', glob }));
  for (const field of ['patterns', 'projectPatterns']) for (const entries of [[], rules.slice(0, 1), rules.slice(1), rules]) {
    const s = simulate(f, { policy: { ...policy, [field]: [...policy[field], ...entries] } });
    const session = await createGitSession(s.deps);
    const all = [...session.policy.patterns, ...session.policy.projectPatterns];
    for (const rule of rules) assert.equal(all.filter(e => e.anchor === 'any' && e.glob.toLowerCase() === rule.glob).length, 1);
    assert.deepEqual(session.policy.projectPatterns.filter(p => p.glob === 'private/**'), policy.projectPatterns);
    assert.equal(ok(await s.run(['head'])).toString().trim(), oid);
  }
});

// Associate conversions with the Git call that caused them. A names-only probe may run clean filters.
function observeFilters(f) {
  f.conversions = { names: [], patch: [] };
  return { execute({ argv, cwd, env }) {
    const { status, signal, stdout, error } = spawnSync('git', argv, { cwd, env, windowsHide: true });
    if (f.exists('../converted')) {
      const phase = argv.includes('--name-only') ? 'names' : 'patch';
      f.conversions[phase].push(...f.get('../converted').trim().split(/\r?\n/));
      fs.unlinkSync(f.at('../converted'));
    }
    return { status, signal, stdout, error: error ?? null, overflow: false };
  } };
}

test('should count a protected edit without patching it when a required clean filter fails (A6.2)', async t => {
  const f = checkout(t, { 'hidden/lilac': 'before\n', safe: 'old\n' });
  f.git('config', 'filter.broken.clean', 'node ../fail.cjs %f');
  f.git('config', 'filter.broken.required', 'true');
  f.write('../fail.cjs', "require('node:fs').appendFileSync('../converted', process.argv[2] + '\\n'); process.exit(1);");
  f.write('.git/info/attributes', 'hidden/* filter=broken\n');
  f.write('hidden/lilac', 'edited fixture\n');
  f.write('safe', 'new\n');
  const before = fs.readFileSync(f.at('.git/index'));
  const patch = ok(await f.run(review, observeFilters(f))).toString();
  assert.ok(patch.startsWith(header('local-worktree', f.head, f.head, f.head, 1)));
  assert.match(patch, /\+new/);
  assert.doesNotMatch(patch, /lilac|edited fixture/);
  assert.deepEqual(f.conversions.patch, []);
  assert.deepEqual(fs.readFileSync(f.at('.git/index')), before);
});

for (const [label, installed] of installedPolicies) {
  for (const args of [['cat', 'HEAD'], ['ls', 'HEAD'], ['grep', 'HEAD', 'x'], ['diff', 'a..b'], ['show', 'HEAD'],
    ['log', '-p', 'HEAD'], committed, review]) {
    test(`should hide environment descendants when ${args.join(' ')} uses ${label} policy (A6.1)`, async t => {
      const f = fixture(t, {}, { git: false });
      const safe = 'src/env/x.ts';
      for (const file of [...envChildren, safe]) {
        const hidden = file !== safe;
        const s = simulate(f, { policy: installed, 'ls-tree': tree(file), cached: index(file), inventory: file + '\0' });
        const r = await s.run(args[0] === 'cat' ? [...args, '--', file] : args);
        if (hidden && args[0] === 'cat') fails(r, 'GIT_SAFE_SECRET');
        else {
          const prefix = [review, committed].includes(args) ? reviewHeader(args, Number(hidden)) : '';
          const body = hidden ? '' : args[0] === 'ls' ? safe + '\0' : 'visible\n';
          assert.equal(ok(r, warning(args, Number(hidden))).toString(), prefix + body, file);
        }
        if (hidden) assert.ok(!s.kinds().includes('content'));
      }
    });
  }
  for (const state of ['tracked', 'staged', 'untracked']) {
    test(`should omit ${state} environment descendants when reviewing with ${label} policy (A6.1)`, async t => {
      const f = fixture(t, {}, { git: false });
      const names = envChildren.join('\0') + '\0';
      const s = simulate(f, { policy: installed, 'ls-tree': state === 'tracked' ? envChildren.map(n => tree(n)).join('') : '',
        cached: state === 'untracked' ? '' : envChildren.map(n => index(n)).join(''),
        others: state === 'untracked' ? names : '', inventory: state === 'untracked' ? '' : names });
      const v = virtual(Buffer.from('invented'), false, f.at(envChildren[0]));
      assert.equal(ok(await s.run(review, { fs: v.fs })).toString(), reviewHeader(review, envChildren.length));
      assert.deepEqual(v.opened, []);
      assert.ok(!s.kinds().includes('content'));
    });
  }
}

test('should count distinct selected paths when protected changes overlap the index and untracked list (A6.2)', async t => {
  const f = checkout(t, { 'hidden/orchid': 'a', 'hidden/dahlia': 'b', 'hidden/lily': 'c', 'private/iris': 'd',
    '.gitignore': 'hidden/ignored\n' });
  f.git('rm', '--cached', '-q', 'hidden/orchid');
  fs.unlinkSync(f.at('hidden/dahlia'));
  f.write('hidden/freesia', 'invented');
  f.write('hidden/ignored', 'invented');
  f.write('private/iris', 'staged');
  f.git('add', '--', 'private/iris');
  const before = fs.readFileSync(f.at('.git/index'));
  for (const [paths, n] of [[[], 4], [['--', 'hidden'], 3], [['--', 'private'], 1], [['--', 'src'], 0]]) {
    const expected = header('local-worktree', f.head, f.head, f.head, n);
    assert.equal(ok(await f.run([...review, ...paths])).toString(), expected);
    const name = out + n + '.diff';
    assert.equal(ok(await f.run([...review, '--out', name, ...paths])).toString(), name + '\n');
    assert.equal(f.get(name), expected);
    assert.deepEqual(fs.readFileSync(f.at('.git/index')), before);
  }
});

for (const args of [review, committed]) {
  const mode = args === review ? 'local' : 'committed';
  test(`should ignore artifacts and duplicates when counting ${mode} protected names (A6.2)`, async t => {
    const f = fixture(t, {}, { git: false });
    const s = simulate(f, { policy: { ...policy, projectPatterns: [root('.ai/**')] },
      'ls-tree': tree('hidden/unmodified'), others: out + '\0', inventory: [out, ignore, 'hidden/a', 'hidden/a', ''].join('\0') });
    assert.equal(ok(await s.run(args)).toString(), reviewHeader(args, 1));
    const [call] = s.calls.filter(c => c.kind === 'inventory');
    assert.equal(s.kinds().filter(k => k === 'inventory').length, 1);
    assert.equal(call.op[0], args === review ? 'diff-index' : 'diff');
    assert.ok(call.op.includes('-z') && call.op.includes(oid));
  });

  for (const [fault, inventory, code] of [['failure', reply('hidden/lupin\0', { status: 1 }), 'GIT_SAFE_GIT'],
    ['broken framing', 'hidden/lupin\0partial', 'GIT_SAFE_RECORD'], ['invalid UTF-8', Buffer.from([255, 0]), 'GIT_SAFE_RECORD']]) {
    test(`should publish nothing when the ${mode} names call returns ${fault} (A6.2)`, async t => {
      const f = fixture(t, {}, { git: false });
      for (const extra of [[], ['--out', out]]) {
        const s = simulate(f, { inventory });
        const r = await s.run([...args, ...extra]);
        fails(r, code);
        assert.doesNotMatch(r.stderr, /lupin|partial|omitted/);
        assert.equal(f.exists(out), false);
      }
    });
  }
}

test('should keep exclusions independent when the names call reports no changes (A6.2)', async t => {
  const f = fixture(t, {}, { git: false });
  const s = simulate(f, { 'ls-tree': tree('hidden/rose') + tree('safe'), cached: index('private/fern'), inventory: '' });
  assert.equal(ok(await s.run(review)).toString(), localHeader + 'visible\n');
  assert.deepEqual(s.calls.filter(c => c.kind === 'content').map(c => c.op.slice(-2)),
    [[':(exclude,literal)hidden/rose', ':(exclude,literal)private/fern']]);
});

for (const args of [['diff', 'a..b'], ['show', 'HEAD'], ['log', '-p', '-n1', 'HEAD'], ['log', 'HEAD'], ['log', '-p', '-n0', 'HEAD']]) {
  test(`should report only distinct omissions on success when running ${args.join(' ')} (A6.2)`, async t => {
    const f = fixture(t, {}, { git: false });
    for (const names of [[], ['hidden/lupin'], ['hidden/lupin', 'private/larkspur', 'hidden/lupin']]) {
      for (const safe of [false, true]) {
        const inventory = [...names, ...(safe ? ['safe'] : [])].map(n => n + '\0').join('');
        const s = simulate(f, { inventory });
        const output = ok(await s.run(args), warning(args, new Set(names).size));
        assert.equal(output.toString(), safe && !args.includes('-n0') ? 'visible\n' : '');
        if (!safe || args.includes('-n0')) assert.ok(!s.kinds().includes('content'));
        else {
          const result = await simulate(f, { inventory, content: reply('lupin', { status: 1 }) }).run(args);
          fails(result, 'GIT_SAFE_GIT');
          assert.doesNotMatch(result.stderr, /omitted|lupin|larkspur/);
        }
      }
    }
  });
}

test('should count only selected names when a protected-only range is narrowed (A6.2)', async t => {
  const f = checkout(t);
  f.write('hidden/magnolia', 'invented-one\n');
  f.write('private/hyacinth', 'invented-two\n');
  f.write('private/primrose', 'invented-three\n');
  const tip = save(f, 'fixture change');
  const range = f.head + '..' + tip;
  for (const [paths, count] of [[[], 3], [['--', 'hidden'], 1], [['--', 'private'], 2], [['--', 'src'], 0]]) {
    for (const args of [['diff', range], ['diff', range, '--name-only'], ['show', tip],
      ['show', tip, '--stat'], ['show', tip, '--name-status'], ['log', '-p', '-n1', range]])
      assert.equal(ok(await f.run([...args, ...paths]), warning(args, count)).length, 0);
    const args = ['review-diff', '--base', f.head, '--head', tip];
    const expected = header('committed-head', f.head, tip, f.head, count);
    assert.equal(ok(await f.run([...args, ...paths])).toString(), expected);
    const name = out + count + '.diff';
    assert.equal(ok(await f.run([...args, '--out', name, ...paths])).toString(), name + '\n');
    assert.equal(f.get(name), expected);
  }
});

test('should count against the merge base when the local branch and base diverge (A6.2)', async t => {
  const f = fixture(t, {}, { git: false });
  const [base, head, merge] = ['a', 'b', 'c'].map(c => c.repeat(40));
  const ids = [base, head];
  const s = simulate(f, { resolve: () => reply(ids.shift() + '\n'), 'merge-base': merge + '\n',
    inventory: 'hidden/lotus\0', 'ls-tree': tree('hidden/lotus') });
  assert.equal(ok(await s.run(['review-diff', '--base', 'topic'])).toString(),
    header('local-worktree', base, head, merge, 1));
  const names = s.calls.filter(c => c.kind === 'inventory');
  assert.equal(names.length, 1);
  assert.equal(names[0].op[0], 'diff-index');
  assert.ok(names[0].op.includes(merge) && !names[0].op.includes(base) && !names[0].op.includes(head));
});
