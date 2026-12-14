import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import { adjudicate } from "../../lib/arena/adjudicate.ts";
import { makeBattle, replayFor, titleFight, verifyBattleId } from "../../lib/arena/battle.ts";
import { createRng } from "../../lib/arena/prng.ts";
import { arenaTitles, buildSnapshot, freshness, titleBySlug, type HostHistory, type HostModels } from "../../lib/arena/snapshot.ts";
import { allocate, buildReplay, eligibleTemplates } from "../../lib/arena/storyboard.ts";
import { validateReplay } from "../../lib/arena/validate.ts";
import type { CategoryTitle } from "../../lib/arena/types.ts";

const models = JSON.parse(readFileSync(new URL("../../lib/models.json", import.meta.url), "utf8")) as HostModels;
const history = JSON.parse(readFileSync(new URL("../../lib/history.json", import.meta.url), "utf8")) as HostHistory;

test("the snapshot mirrors the host's published titles exactly", () => {
  const snapshot = buildSnapshot(models, history);
  for (const title of snapshot.titles) {
    const host = models.categories[title.id];
    assert.equal(title.champion.displayName, host.leader.name);
    assert.equal(title.challenger.displayName, host.runner_up.name);
    assert.equal(title.openPick.displayName, host.open_source_pick.name);
    assert.equal(title.primarySignal, host.primary_signal);
    assert.equal(title.pending?.name ?? null, host.pending_leader?.name ?? null);
  }
  assert.deepEqual(snapshot.issues, []);
  assert.equal(buildSnapshot(models, history).id, snapshot.id, "same data, same snapshot id");
});

test("only text categories enter the arena", () => {
  const slugs = arenaTitles(buildSnapshot(models, history)).map((title) => title.slug);
  assert.ok(!slugs.includes("images") && !slugs.includes("video"));
  assert.ok(slugs.includes("general"));
});

test("every current title fight is official, won by the confirmed champion, and replays cleanly", () => {
  const snapshot = buildSnapshot(models, history);
  for (const title of arenaTitles(snapshot)) {
    const battle = titleFight(snapshot, title);
    assert.ok(battle, `${title.slug} has an official title fight`);
    assert.equal(battle.outcome, "a", "the champion is on the left and wins");
    assert.equal(battle.kind, "title");
    assert.ok(verifyBattleId(battle));
    const { replay, problems } = replayFor(battle, title.name);
    assert.deepEqual(problems, []);
    assert.ok(replay && replay.durationTicks >= 20 * 60 && replay.durationTicks <= 36 * 60, `${title.slug} lasts ${replay?.durationTicks}`);
  }
});

test("the host's close-race rule carries through", () => {
  const snapshot = buildSnapshot(models, history);
  const legal = titleBySlug(snapshot, "legal")!;
  assert.equal(legal.closeRace, true, "88.5 vs 88.3 is within 1%");
  const battle = titleFight(snapshot, legal)!;
  const { replay } = replayFor(battle, legal.name);
  assert.equal(replay!.storyboard, "narrow-defense");
});

function fakeTitle(scores: [number | null, number | null, number | null], signal = "LMArena Text overall"): CategoryTitle {
  const fighter = (name: string, provider: string, score: number | null, slot: "champion" | "challenger" | "open") => ({
    id: name.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
    displayName: name,
    provider,
    factionId: "independent",
    modality: "text" as const,
    evidence: { categoryId: "general", primarySignal: signal, score, unit: "rating", direction: "higher" as const, context: "", sourceUrl: "", checked: "2026-12-01", slot },
  });
  return {
    id: "general",
    slug: "general",
    name: "General & Everyday",
    emoji: "",
    modality: "text",
    primarySignal: signal,
    champion: fighter("Fixture Alpha", "Anthropic", scores[0], "champion"),
    challenger: fighter("Fixture Beta", "Google", scores[1], "challenger"),
    openPick: fighter("Fixture Gamma", "Moonshot AI", scores[2], "open"),
    badge: "",
    closeRace: scores[0] !== null && scores[1] !== null && Math.abs(scores[0] - scores[1]) / scores[0] <= 0.01,
    pending: null,
  };
}

test("adjudication never overrides or invents a result", () => {
  const ok = fakeTitle([1500, 1450, 1400]);
  assert.equal(adjudicate(ok, "fixture-alpha", "fixture-beta").outcome, "a");
  assert.equal(adjudicate(ok, "fixture-beta", "fixture-alpha").outcome, "b", "seat order does not change the winner");
  assert.equal(adjudicate(ok, "fixture-beta", "fixture-gamma").kind, "ranking");
  assert.equal(adjudicate(ok, "fixture-gamma", "fixture-beta").outcome, "b");
  const inverted = fakeTitle([1400, 1450, 1300]);
  assert.equal(adjudicate(inverted, "fixture-alpha", "fixture-beta").status, "unavailable", "data contradicting the title is not overridden");
  assert.equal(adjudicate(ok, "fixture-alpha", "someone-else").status, "unavailable");
  assert.equal(adjudicate(fakeTitle([1500, null, 1400]), "fixture-alpha", "fixture-beta").status, "unavailable", "missing score");
  assert.equal(adjudicate(fakeTitle([1500, 1450, 1400], "Some New Board"), "fixture-alpha", "fixture-beta").status, "unavailable", "unknown board");
  const tie = fakeTitle([1500, 1450, 1450]);
  assert.equal(adjudicate(tie, "fixture-beta", "fixture-gamma").outcome, "draw", "a draw only when the data is level");
  assert.equal(adjudicate({ ...ok, modality: "image" }, "fixture-alpha", "fixture-beta").status, "unavailable");
});

test("1,200 seeded fixtures: replays always validate and always match the official outcome", () => {
  const rng = createRng("fixtures");
  let checked = 0;
  for (let i = 0; i < 400; i++) {
    const top = rng.int(1000, 2000);
    const second = top - rng.int(0, 60);
    const third = rng.chance(0.2) ? second : second - rng.int(0, 80);
    const title = fakeTitle([top, second, third]);
    const snapshot = { id: `fixture-${i}`, schemaVersion: 1 as const, rankingsDate: "2026-12-01", titles: [title], history: [], issues: [] };
    const pairs: [string, string][] = [
      ["fixture-alpha", "fixture-beta"],
      ["fixture-gamma", "fixture-alpha"],
      ["fixture-beta", "fixture-gamma"],
    ];
    for (const [a, b] of pairs) {
      const battle = makeBattle(snapshot, title, a, b, i % 3);
      assert.ok(battle);
      const verdict = adjudicate(title, a, b);
      assert.equal(battle.outcome, verdict.outcome);
      const { replay, problems } = replayFor(battle, title.name);
      assert.deepEqual(problems, [], `fixture ${i} ${a} v ${b}`);
      const again = replayFor(battle, title.name).replay!;
      assert.equal(again.hash, replay!.hash, "same record, same replay");
      checked++;
    }
  }
  assert.equal(checked, 1200);
});

test("cosmetic variants change the cut, never the result", () => {
  const title = fakeTitle([1500, 1400, 1300]);
  const snapshot = { id: "variants", schemaVersion: 1 as const, rankingsDate: "2026-12-01", titles: [title], history: [], issues: [] };
  const hashes = new Set<string>();
  for (let variant = 0; variant < 12; variant++) {
    const battle = makeBattle(snapshot, title, "fixture-alpha", "fixture-beta", variant)!;
    assert.equal(battle.outcome, "a");
    hashes.add(replayFor(battle, title.name).replay!.hash);
  }
  assert.ok(hashes.size > 3, "variants look different");
});

test("every template is valid for every eligible outcome", () => {
  for (const outcome of ["a", "b", "draw"] as const) {
    for (const close of [true, false]) {
      for (const template of eligibleTemplates(outcome, close)) {
        for (let s = 0; s < 30; s++) {
          const replay = buildReplay({
            battle: { id: "t", outcome, closeRace: close, seed: `seed-${s}`, kind: "title", mode: "championship" },
            names: { a: "A", b: "B", factionA: "X", factionB: "Y", category: "General" },
            templateId: template.id,
          });
          assert.deepEqual(validateReplay(replay, outcome), [], `${template.id} ${outcome} ${s}`);
        }
      }
    }
  }
});

test("a tampered replay or record is caught", () => {
  const snapshot = buildSnapshot(models, history);
  const title = arenaTitles(snapshot)[0];
  const battle = titleFight(snapshot, title)!;
  const { replay } = replayFor(battle, title.name);
  const flipped = { ...replay!, events: replay!.events.map((e) => (e.kind === "result" ? { ...e, outcome: "b" as const } : e)) };
  assert.ok(validateReplay(flipped, "a").length > 0);
  assert.equal(verifyBattleId({ ...battle, outcome: "b" }), false);
});

test("a weekly re-check that changes nothing keeps the same battle; new scores make a new one", () => {
  const title = fakeTitle([1500, 1450, 1400]);
  const snap = (id: string) => ({ id, schemaVersion: 1 as const, rankingsDate: id, titles: [title], history: [], issues: [] });
  const first = makeBattle(snap("2026-12-01"), title, "fixture-alpha", "fixture-beta")!;
  const rechecked = {
    ...title,
    champion: { ...title.champion, evidence: { ...title.champion.evidence, checked: "2026-12-08", context: "Reworded." } },
  };
  const second = makeBattle(snap("2026-12-08"), rechecked, "fixture-alpha", "fixture-beta")!;
  assert.equal(second.id, first.id);
  const moved = { ...title, champion: { ...title.champion, evidence: { ...title.champion.evidence, score: 1510 } } };
  assert.notEqual(makeBattle(snap("2026-12-08"), moved, "fixture-alpha", "fixture-beta")!.id, first.id);
});

test("allocate splits exactly", () => {
  const rng = createRng("allocate");
  for (let i = 0; i < 500; i++) {
    const weights = Array.from({ length: rng.int(1, 9) }, () => rng.int(1, 9));
    const total = rng.int(weights.length, 120);
    const parts = allocate(total, weights);
    assert.equal(parts.reduce((a, b) => a + b, 0), total);
    assert.ok(parts.every((p) => p >= 1));
  }
});

test("freshness follows the 14 / 30 day policy", () => {
  assert.equal(freshness("2026-12-01", new Date("2026-12-10")), "fresh");
  assert.equal(freshness("2026-12-01", new Date("2026-12-20")), "aging");
  assert.equal(freshness("2026-12-01", new Date("2027-01-05")), "stale");
});

test("authoritative arena code never uses Math.random", () => {
  const dir = new URL("../../lib/arena/", import.meta.url);
  for (const file of readdirSync(dir).filter((name) => name.endsWith(".ts"))) {
    assert.ok(!readFileSync(new URL(file, dir), "utf8").includes("Math.random"), file);
  }
});
