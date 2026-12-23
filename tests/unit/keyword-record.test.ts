import assert from "node:assert/strict";
import { test } from "node:test";
import { store } from "../../ui/db.ts";
import { createEmptyProject } from "../../ui/project.ts";
import * as state from "../../ui/state.ts";

const cardByTitle = (title: string) =>
  state.project.value!.cards.find((card) => card.title === title)!;

async function withProject(
  name: string,
  run: (seed: ReturnType<typeof createEmptyProject>) => Promise<void>,
): Promise<void> {
  const seed = createEmptyProject(name);
  state.installStoreForTests({
    ...store,
    loadProject: async (id) => (id === seed.id ? seed : store.loadProject(id)),
    saveProject: async () => {},
  });
  try {
    await state.switchProject(seed.id);
    await run(seed);
  } finally {
    state.clearSearchKeyword();
    state.stopDigging();
    state.search.value = "";
    state.installStoreForTests(store);
  }
}

test("decodeUrlForSearch restores Japanese and treats plus as space", () => {
  assert.equal(
    state.decodeUrlForSearch(
      "https://www.google.com/search?q=%E6%98%9F%E8%A6%8B+%E5%BB%83%E5%A2%9F",
    ),
    "https://www.google.com/search?q=星見 廃墟",
  );
  assert.equal(
    state.decodeUrlForSearch("https://example.com/%E6%98"),
    "https://example.com/%E6%98",
  );
  assert.equal(
    state.decodeUrlForSearch("https://example.com/%ZZ"),
    "https://example.com/%ZZ",
  );
  assert.equal(
    state.decodeUrlForSearch("https://example.com/%E6%98%9F%E8%A6%8B%E0"),
    "https://example.com/星見%E0",
  );
});

test("search matches a decoded card URL without changing the saved URL", async () => {
  await withProject("url-search", async () => {
    const encoded =
      "https://www.google.com/search?q=%E6%98%9F%E8%A6%8B+%E5%BB%83%E5%A2%9F";
    await state.addCard("検索結果", { url: encoded });
    await state.addCard("壊れたURL", { url: "https://example.com/%E6%98" });

    state.search.value = "廃墟";
    assert.deepEqual(
      state.filteredCards.value.map((card) => card.title),
      ["検索結果"],
    );
    assert.equal(cardByTitle("検索結果").url, encoded);

    state.search.value = "example";
    assert.deepEqual(
      state.filteredCards.value.map((card) => card.title),
      ["壊れたURL"],
    );
  });
});

test("active keyword is written into new card bodies", async () => {
  await withProject("keyword-body", async () => {
    state.setSearchKeyword("  星見 廃墟  ");
    await state.addCard("公式サイト");
    await state.addCard("日誌", { body: "鍵の場所" });

    assert.equal(cardByTitle("公式サイト").body, "検索: 星見 廃墟");
    assert.equal(cardByTitle("日誌").body, "鍵の場所\n検索: 星見 廃墟");

    state.search.value = "廃墟";
    assert.deepEqual(
      state.filteredCards.value.map((card) => card.title).sort(),
      ["公式サイト", "日誌"],
    );
  });
});

test("starting to dig from a card clears the keyword; stopping does not", async () => {
  await withProject("keyword-dig", async () => {
    const parentId = await state.addCard("観測所");
    assert.ok(parentId);
    state.setSearchKeyword("星見 廃墟");
    state.startDigging(parentId!);
    assert.equal(state.searchKeyword.value, null);

    state.setSearchKeyword("星見 廃墟");
    assert.equal(state.searchKeyword.value, "星見 廃墟");
    state.stopDigging();
    assert.equal(state.searchKeyword.value, "星見 廃墟");

    await state.addCard("掘った先");
    assert.equal(cardByTitle("掘った先").body, "検索: 星見 廃墟");
    assert.equal(cardByTitle("掘った先").foundVia, undefined);
  });
});

test("switching cases clears the session keyword", async () => {
  const first = createEmptyProject("case-a");
  const second = createEmptyProject("case-b");
  const saved = new Map([
    [first.id, first],
    [second.id, second],
  ]);
  state.installStoreForTests({
    ...store,
    loadProject: async (id) => saved.get(id) ?? null,
    saveProject: async (project) => {
      saved.set(project.id, project);
    },
  });
  try {
    await state.switchProject(first.id);
    state.setSearchKeyword("星見 廃墟");
    await state.switchProject(second.id);
    assert.equal(state.searchKeyword.value, null);
    await state.addCard("別ケース");
    assert.equal(cardByTitle("別ケース").body, undefined);
  } finally {
    state.clearSearchKeyword();
    state.installStoreForTests(store);
  }
});
