import assert from "node:assert/strict";
import { test } from "node:test";
import { store } from "../../ui/db.ts";
import { createEmptyProject } from "../../ui/project.ts";
import * as state from "../../ui/state.ts";

const lit = () => {
  const ids = state.boardLitIds.value;
  if (!ids) return null;
  return state.project
    .value!.cards.filter((card) => ids.has(card.id))
    .map((card) => card.title)
    .sort();
};

test("board follows the log filter only while reflection is on", async () => {
  const empty = createEmptyProject("filter");
  const card = (id: string, extra = {}) => ({
    id,
    title: id,
    tags: [] as string[],
    foundAt: 1,
    ...extra,
  });
  const seed = {
    ...empty,
    cards: [
      card("finding", { tags: ["clue"] }),
      card("thought", { role: "thought" as const }),
      card("other"),
    ],
    links: [{ id: "l", from: "finding", to: "thought", kind: "connects" }],
    boards: [
      {
        ...empty.boards[0]!,
        cardIds: ["finding", "thought", "other"],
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

    state.findingOnly.value = true;
    assert.equal(lit(), null);

    state.boardFilterSync.value = true;
    assert.deepEqual(lit(), ["finding", "other"]);

    // Placement filters do not apply to the board.
    state.unplacedOnly.value = true;
    assert.deepEqual(lit(), ["finding", "other"]);
    state.unplacedOnly.value = false;

    // Collapsed branches do not apply either.
    state.collapsedStreamBranches.value = new Set(["finding"]);
    assert.deepEqual(lit(), ["finding", "other"]);

    // Selected cards and the ends of a selected thread stay lit.
    state.selectSingleCard("thought");
    assert.deepEqual(lit(), ["finding", "other", "thought"]);
    state.clearCardSelection();
    state.selectedLinkId.value = "l";
    assert.deepEqual(lit(), ["finding", "other", "thought"]);
    state.selectedLinkId.value = null;

    // Tag focus does not type into search; focus still narrows the board.
    state.findingOnly.value = false;
    state.setFocusViewByTag("clue");
    assert.equal(state.search.value, "");
    state.expandFocusHops();
    assert.deepEqual(lit(), ["finding", "thought"]);
    assert.deepEqual(
      state.filteredCards.value.map((card) => card.id).sort(),
      ["finding"],
    );
    state.clearFocusView();

    // A card made under the filter stays lit until the filter changes.
    state.search.value = "nothing matches";
    assert.deepEqual(lit(), []);
    await state.addCard("new card");
    state.clearCardSelection();
    assert.deepEqual(lit(), ["new card"]);
    state.search.value = "still nothing";
    assert.deepEqual(lit(), []);

    // Switching projects turns it off.
    await state.createProject("next");
    assert.equal(state.boardFilterSync.value, false);
  } finally {
    state.installStoreForTests(store);
  }
});
