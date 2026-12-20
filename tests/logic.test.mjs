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

const factory = new Function(
  "state",
  "getCooldownRemainingMs",
  [
    extractFunction("escapeCSVCell"),
    extractFunction("usernamesFromInstagramEntries"),
    extractFunction("parseInstagramDataJson"),
    extractFunction("buildUsersFromInstagramFile"),
    extractFunction("readZipTextEntries"),
    extractFunction("evaluateUnfollowEligibility"),
    extractFunction("reconcileLostFollowers"),
    extractFunction("buildLostViewUsers"),
    "return { escapeCSVCell, usernamesFromInstagramEntries, parseInstagramDataJson, buildUsersFromInstagramFile, readZipTextEntries, evaluateUnfollowEligibility, reconcileLostFollowers, buildLostViewUsers };",
  ].join("\n")
);
const api = factory(state, getCooldownRemainingMs);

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
