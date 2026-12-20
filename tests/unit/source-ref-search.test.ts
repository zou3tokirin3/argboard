import assert from "node:assert/strict";
import { test } from "node:test";
import { store } from "../../ui/db.ts";
import { createEmptyProject } from "../../ui/project.ts";
import * as state from "../../ui/state.ts";

const titles = (cards: readonly { title: string }[]) =>
  cards.map((card) => card.title).sort();

const lit = () => {
  const ids = state.boardLitIds.value;
  if (!ids) return null;
  return titles(state.project.value!.cards.filter((card) => ids.has(card.id)));
};

const cardOf = (id: string) =>
  state.project.value!.cards.find((card) => card.id === id)!;

test("search also matches the current title of the source card", async () => {
  const empty = createEmptyProject("source-ref");
  const seed = {
    ...empty,
    cards: [
      { id: "root", title: "星図アーカイブ", foundAt: 1 },
      {
        id: "site",
        title: "星見観測所の公式サイト",
        foundAt: 2,
        foundVia: "root",
      },
      {
        id: "diary",
        title: "管理人の日誌",
        role: "thought" as const,
        foundAt: 3,
        foundVia: "site",
      },
      { id: "other", title: "無関係", foundAt: 4 },
    ],
    boards: [
      {
        ...empty.boards[0]!,
        cardIds: ["root", "site", "diary", "other"],
        positions: {},
      },
    ],
  } as typeof empty;
  state.installStoreForTests({
    ...store,
    loadProject: async () => seed,
    saveProject: async () => {},
  });
  try {
    await state.switchProject(seed.id);

    // The child title no longer carries "親 › ", yet the source name finds it.
    state.search.value = "観測所";
    assert.deepEqual(titles(state.filteredCards.value), [
      "星見観測所の公式サイト",
      "管理人の日誌",
    ]);

    // Only one hop: the grandparent's name does not reach the grandchild.
    state.search.value = "星図";
    assert.deepEqual(titles(state.filteredCards.value), [
      "星図アーカイブ",
      "星見観測所の公式サイト",
    ]);

    // The hint line is for the search hit via the source, not for own matches.
    state.search.value = "観測所";
    assert.equal(
      state.searchHitViaTitle(cardOf("diary")),
      "星見観測所の公式サイト",
    );
    assert.equal(state.searchHitViaTitle(cardOf("site")), null);
    state.search.value = "日誌";
    assert.equal(state.searchHitViaTitle(cardOf("diary")), null);

    // "考察のみ" hides the source; the child still shows and explains why.
    state.search.value = "観測所";
    state.thoughtOnly.value = true;
    assert.deepEqual(titles(state.filteredCards.value), ["管理人の日誌"]);
    assert.equal(
      state.searchHitViaTitle(cardOf("diary")),
      "星見観測所の公式サイト",
    );
    state.thoughtOnly.value = false;

    // The board reflection uses the same match.
    state.boardFilterSync.value = true;
    assert.deepEqual(lit(), ["星見観測所の公式サイト", "管理人の日誌"]);
    state.boardFilterSync.value = false;

    // Renaming the source moves the hit to the new name.
    await state.updateCard("site", { title: "天文台の公式サイト" });
    state.search.value = "観測所";
    assert.deepEqual(titles(state.filteredCards.value), []);
    state.search.value = "天文台";
    assert.deepEqual(titles(state.filteredCards.value), [
      "天文台の公式サイト",
      "管理人の日誌",
    ]);

    // Removing the source drops the hit without throwing.
    await state.removeCard("site");
    assert.deepEqual(titles(state.filteredCards.value), []);
    assert.equal(state.searchHitViaTitle(cardOf("diary")), null);
    state.search.value = "日誌";
    assert.deepEqual(titles(state.filteredCards.value), ["管理人の日誌"]);
  } finally {
    state.search.value = "";
    state.installStoreForTests(store);
  }
});
