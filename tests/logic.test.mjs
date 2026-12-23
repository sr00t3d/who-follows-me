import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const source = readFileSync(join(root, "contentScript.js"), "utf8");

// Extrai uma função nomeada do código real (contagem de chaves), para o
// teste rodar sobre o código que vai para a loja, não sobre uma cópia.
function extractFunction(name) {
  let start = source.indexOf(`function ${name}(`);
  if (source.slice(start - 6, start) === "async ") start -= 6;
  assert.notEqual(start, -1, `função ${name} não encontrada`);
  let depth = 0;
  for (let i = source.indexOf(") {", start) + 2; i < source.length; i += 1) {
    if (source[i] === "{") depth += 1;
    if (source[i] === "}") {
      depth -= 1;
      if (depth === 0) return source.slice(start, i + 1);
    }
  }
  throw new Error(`função ${name} sem fechamento`);
}

const state = {
  dataSource: "live",
  unfollowed: new Set(),
  protectedIds: new Set(),
  notes: {},
  settings: { blacklistVerified: true, blacklistPrivate: false, blacklistWithNote: false, safeMode: false },
};
const getCooldownRemainingMs = () => 0;

const HISTORY_LIMIT = 30;
const factory = new Function(
  "state",
  "getCooldownRemainingMs",
  "HISTORY_LIMIT",
  [
    extractFunction("escapeCSVCell"),
    extractFunction("usernamesFromInstagramEntries"),
    extractFunction("parseInstagramDataJson"),
    extractFunction("buildUsersFromInstagramFile"),
    extractFunction("readZipTextEntries"),
    extractFunction("evaluateUnfollowEligibility"),
    extractFunction("reconcileLostFollowers"),
    extractFunction("buildLostViewUsers"),
    extractFunction("buildHistoryEntry"),
    extractFunction("diffHistoryEntries"),
    extractFunction("historyChartPoints"),
    extractFunction("toTXT"),
    extractFunction("isDefaultAvatar"),
    extractFunction("safeProfilePicUrl"),
    extractFunction("sanitizeId"),
    extractFunction("sanitizeIdList"),
    extractFunction("sanitizeNotesMap"),
    extractFunction("sanitizeHistoryItems"),
    extractFunction("sanitizeSettings"),
    extractFunction("sanitizeScheduleConfig"),
    extractFunction("sanitizeUserSnapshot"),
    extractFunction("filterUsersByFlags"),
    extractFunction("buildCopySelectionText"),
    extractFunction("sanitizeLostFollowers"),
    extractFunction("parseBackupPayload"),
    extractFunction("buildBackupPayload"),
    extractFunction("buildSpreadsheetRows"),
    extractFunction("crc32"),
    extractFunction("buildZipStore"),
    extractFunction("escapeXmlText"),
    extractFunction("buildXlsxBytes"),
    "return { escapeCSVCell, usernamesFromInstagramEntries, parseInstagramDataJson, buildUsersFromInstagramFile, readZipTextEntries, evaluateUnfollowEligibility, reconcileLostFollowers, buildLostViewUsers, buildHistoryEntry, diffHistoryEntries, historyChartPoints, toTXT, filterUsersByFlags, buildCopySelectionText, parseBackupPayload, buildBackupPayload, buildSpreadsheetRows, crc32, buildXlsxBytes };",
  ].join("\n")
);
const api = factory(state, getCooldownRemainingMs, HISTORY_LIMIT);

test("CSV neutraliza fórmula de planilha", () => {
  assert.equal(api.escapeCSVCell("=2+2"), "\"'=2+2\"");
  assert.equal(api.escapeCSVCell("+cmd"), "\"'+cmd\"");
  assert.equal(api.escapeCSVCell("@usuario"), "\"'@usuario\"");
  assert.equal(api.escapeCSVCell("nome normal"), "\"nome normal\"");
});

test("parser do arquivo oficial: seguidores (array)", () => {
  const parsed = [
    { title: "", string_list_data: [{ href: "https://www.instagram.com/amiga", value: "Amiga", timestamp: 1 }] },
    { title: "", string_list_data: [{ href: "https://www.instagram.com/loja.x", timestamp: 2 }] },
  ];
  const result = api.parseInstagramDataJson(parsed);
  assert.equal(result.kind, "followers");
  assert.deepEqual(result.usernames, ["amiga", "loja.x"]);
});

test("parser do arquivo oficial: seguindo (relationships_following)", () => {
  const parsed = {
    relationships_following: [
      { title: "famoso", string_list_data: [{ href: "https://www.instagram.com/famoso", timestamp: 1 }] },
      { title: "amiga", string_list_data: [{ href: "https://www.instagram.com/amiga", timestamp: 2 }] },
    ],
  };
  const result = api.parseInstagramDataJson(parsed);
  assert.equal(result.kind, "following");
  assert.deepEqual(result.usernames, ["famoso", "amiga"]);
});

test("arquivo inválido retorna null", () => {
  assert.equal(api.parseInstagramDataJson({ qualquer: 1 }), null);
  assert.equal(api.parseInstagramDataJson("texto"), null);
});

test("cruzamento marca quem segue de volta", () => {
  const users = api.buildUsersFromInstagramFile(["amiga", "famoso"], ["amiga"]);
  assert.equal(users[0].followsViewer, true);
  assert.equal(users[1].followsViewer, false);
  assert.equal(users[1].id, "file:famoso");
});

test("modo arquivo bloqueia remoção", () => {
  state.dataSource = "file";
  const check = api.evaluateUnfollowEligibility({ id: "file:famoso", followsViewer: false });
  assert.equal(check.ok, false);
  assert.equal(check.reason, "file-mode");
  state.dataSource = "live";
});

test("regras de remoção: protegido, segue de volta e verificado", () => {
  state.protectedIds.add("1");
  assert.equal(api.evaluateUnfollowEligibility({ id: "1", followsViewer: false }).reason, "protected");
  assert.equal(api.evaluateUnfollowEligibility({ id: "2", followsViewer: true }).reason, "follows-back");
  assert.equal(
    api.evaluateUnfollowEligibility({ id: "3", followsViewer: false, isVerified: true }).reason,
    "blacklist-verified"
  );
  assert.equal(api.evaluateUnfollowEligibility({ id: "4", followsViewer: false }).ok, true);
});

test("versões de manifest e package batem", () => {
  const manifest = JSON.parse(readFileSync(join(root, "manifest.json"), "utf8"));
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  assert.equal(manifest.version, pkg.version);
  assert.equal(manifest.manifest_version, 3);
  assert.deepEqual(manifest.host_permissions, ["https://www.instagram.com/*"]);
});

test("locales da loja são JSON válido com nome e descrição", () => {
  for (const locale of ["en", "pt_BR", "es"]) {
    const messages = JSON.parse(readFileSync(join(root, "_locales", locale, "messages.json"), "utf8"));
    assert.ok(messages.appName.message.length > 0, locale);
    assert.ok(messages.appDesc.message.length > 0, locale);
    assert.ok(messages.appDesc.message.length <= 132, `${locale} resumo acima de 132`);
  }
});

test("Perdidos: quem voltou a seguir sai do histórico", () => {
  const lost = [{ id: "1", username: "voltou" }, { id: "2", username: "sumiu" }];
  assert.deepEqual(api.reconcileLostFollowers(lost, new Set(["1"])), [{ id: "2", username: "sumiu" }]);
});

test("Perdidos: lista mostra histórico mesmo fora de quem segue hoje", () => {
  const users = [{ id: "2", username: "sumiu", followsViewer: false }];
  const lost = [
    { id: "2", username: "sumiu", lostAt: 10 },
    { id: "3", username: "antigo", fullName: "Antigo", lostAt: 5 },
  ];
  const view = api.buildLostViewUsers(users, lost);
  assert.equal(view.length, 2);
  assert.equal(view[0].lostAt, 10);
  assert.equal(view[1].username, "antigo");
  assert.equal(view[1].historyOnly, true);
});

test("Perdidos: perfil só do histórico não pode ser removido", () => {
  const check = api.evaluateUnfollowEligibility({ id: "3", username: "antigo", followsViewer: false, historyOnly: true });
  assert.equal(check.ok, false);
  assert.equal(check.reason, "history-only");
  // Quem ele ainda segue continua removível na aba Perdidos.
  assert.equal(api.evaluateUnfollowEligibility({ id: "2", username: "sumiu", followsViewer: false }).ok, true);
});

test("histórico: entrada resume a análise", () => {
  const entry = api.buildHistoryEntry({
    timestamp: "2026-12-21T00:00:00.000Z",
    totalFollowing: 3,
    source: "file",
    users: [
      { username: "amiga", followsViewer: true },
      { username: "famoso", followsViewer: false },
      { username: "loja", followsViewer: false },
    ],
  });
  assert.equal(entry.totalProfiles, 3);
  assert.equal(entry.totalNonFollowers, 2);
  assert.equal(entry.totalFollowersBack, 1);
  assert.equal(entry.source, "file");
  assert.deepEqual(entry.nonFollowerUsernames, ["famoso", "loja"]);
});

test("histórico: diferença mostra quem entrou e saiu", () => {
  const prev = { totalFollowing: 10, totalFollowersBack: 6, totalNonFollowers: 4, nonFollowerUsernames: ["a", "b"] };
  const cur = { totalFollowing: 12, totalFollowersBack: 7, totalNonFollowers: 5, nonFollowerUsernames: ["b", "c"] };
  const diff = api.diffHistoryEntries(prev, cur);
  assert.deepEqual(diff.entered, ["c"]);
  assert.deepEqual(diff.left, ["a"]);
  assert.equal(diff.followingDelta, 2);
  assert.equal(diff.followersBackDelta, 1);
  assert.equal(api.diffHistoryEntries(null, cur), null);
});

test("histórico: pontos do gráfico ficam dentro da caixa", () => {
  const points = api.historyChartPoints(
    [{ totalFollowing: 0 }, { totalFollowing: 50 }, { totalFollowing: 100 }],
    "totalFollowing", 320, 110
  ).split(" ").map((pair) => pair.split(",").map(Number));
  assert.equal(points.length, 3);
  assert.ok(points.every(([x, y]) => x >= 0 && x <= 320 && y >= 0 && y <= 110));
  assert.ok(points[2][1] < points[0][1]);
  assert.equal(api.historyChartPoints([], "totalFollowing", 320, 110), "");
});

test("TXT: uma linha por perfil com status", () => {
  const txt = api.toTXT(
    [
      { username: "amiga", fullName: "Amiga", followsViewer: true },
      { username: "famoso", fullName: "", followsViewer: false },
    ],
    { followsBack: "segue de volta", doesNotFollowBack: "não segue de volta" }
  );
  const lines = txt.split("\n");
  assert.equal(lines.length, 2);
  assert.match(lines[0], /^@amiga - Amiga - segue de volta - https:/);
  assert.match(lines[1], /^@famoso - não segue de volta/);
});


test("filtros: verificada, privada e sem foto combinam", () => {
  const users = [
    { id: "1", username: "famosa", isVerified: true, isPrivate: false, profilePic: "https://x/foto.jpg" },
    { id: "2", username: "fechada", isVerified: false, isPrivate: true, profilePic: "" },
    { id: "3", username: "ambas", isVerified: true, isPrivate: true, profilePic: "" },
  ];
  assert.deepEqual(api.filterUsersByFlags(users, { verified: true }).map((u) => u.id), ["1", "3"]);
  assert.deepEqual(api.filterUsersByFlags(users, { private: true, noPic: true }).map((u) => u.id), ["2", "3"]);
  assert.deepEqual(api.filterUsersByFlags(users, { verified: true, private: true, noPic: true }).map((u) => u.id), ["3"]);
  assert.equal(api.filterUsersByFlags(users, {}).length, 3);
});

test("copiar seleção: só marcados, na ordem da lista", () => {
  const users = [{ id: "1", username: "amiga" }, { id: "2", username: "famoso" }, { id: "3", username: "loja" }];
  assert.equal(api.buildCopySelectionText(users, new Set(["3", "1"])), "@amiga\n@loja");
  assert.equal(api.buildCopySelectionText(users, new Set()), "");
});

test("backup: ida e volta preserva histórico, protegidos, notas e configurações", () => {
  const backup = api.buildBackupPayload({
    version: "2.0.7",
    viewerId: "123",
    totalFollowing: 2,
    settings: { language: "pt", speed: "slow", filterVerified: true, hacker: "x" },
    protectedIds: ["1", "1", "id inválido!"],
    notes: { 1: "cliente", "bad id": "x" },
    history: [{ timestamp: "2026-12-22T00:00:00.000Z", totalFollowing: 2, totalProfiles: 2, totalNonFollowers: 1, nonFollowerUsernames: ["famoso"] }],
    lostFollowers: [{ id: "9", username: "sumiu", lostAt: 5 }],
    lastUsers: [{ id: "1", username: "amiga", followsViewer: true }, { id: "2", username: "famoso", followsViewer: false }],
    schedule: { enabled: true, frequencyType: "daily", dailyTime: "09:00", weekDays: [1, 9] },
  });
  const parsed = api.parseBackupPayload(JSON.parse(JSON.stringify(backup)));
  assert.equal(parsed.viewerId, "123");
  assert.deepEqual(parsed.protectedIds, ["1"]);
  assert.deepEqual(parsed.notes, { 1: "cliente" });
  assert.equal(parsed.history.length, 1);
  assert.equal(parsed.history[0].totalFollowersBack, 1);
  assert.equal(parsed.settings.language, "pt");
  assert.equal(parsed.settings.filterVerified, true);
  assert.equal(parsed.settings.hacker, undefined);
  assert.equal(parsed.users.length, 2);
  assert.deepEqual(parsed.schedule.weekDays, [1]);
});

test("backup: aceita arquivo antigo de protegidos e rejeita arquivo estranho", () => {
  const old = api.parseBackupPayload({ protectedUsers: [{ id: "7", username: "amiga" }], notes: { 7: "amiga" } });
  assert.deepEqual(old.protectedIds, ["7"]);
  assert.equal(api.parseBackupPayload({ qualquer: 1 }), null);
  assert.equal(api.parseBackupPayload("texto"), null);
});

test("xlsx: zip válido com planilha escapada e sem fórmula", () => {
  const rows = api.buildSpreadsheetRows(
    [{ id: "1", username: "loja", fullName: "=2+2 & <b>", followsViewer: false, isPrivate: true, isVerified: false }],
    new Set(["1"]),
    { 1: "nota" }
  );
  const bytes = api.buildXlsxBytes(rows);
  assert.equal(bytes[0], 0x50); // P
  assert.equal(bytes[1], 0x4b); // K
  const text = new TextDecoder().decode(bytes);
  assert.match(text, /\[Content_Types\]\.xml/);
  assert.match(text, /xl\/worksheets\/sheet1\.xml/);
  assert.match(text, /'=2\+2 &amp; &lt;b&gt;/);
  assert.match(text, /@|loja/);
  // CRC32 conhecido de "123456789"
  assert.equal(api.crc32(new TextEncoder().encode("123456789")), 0xcbf43926);
});

test("painel lateral: manifest Chrome e transformação Firefox", () => {
  const manifest = JSON.parse(readFileSync(join(root, "manifest.json"), "utf8"));
  assert.equal(manifest.side_panel.default_path, "sidepanel.html");
  assert.ok(manifest.permissions.includes("sidePanel"));
  const firefoxBuild = readFileSync(join(root, "build-firefox.js"), "utf8");
  assert.match(firefoxBuild, /sidebar_action/);
  assert.match(firefoxBuild, /sidepanel\.html/);
  for (const file of ["sidepanel.html", "sidepanel.js", "sidepanel.css"]) {
    assert.ok(readFileSync(join(root, file), "utf8").length > 0, file);
  }
});
