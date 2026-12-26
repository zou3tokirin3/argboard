import assert from "node:assert/strict";
import { test } from "node:test";
import {
  shouldShowEntranceNotice,
  shouldShowShareButton,
} from "../../ui/sharing-host.ts";

for (const hostname of [
  "argboard.github.io",
  "zou3tokirin3.github.io",
  "GITHUB.IO",
  "team.github.io.",
]) {
  test(`share button is hidden on Pages: ${hostname}`, () => {
    assert.equal(shouldShowShareButton(hostname), false);
  });
  test(`entrance notice is shown on Pages: ${hostname}`, () => {
    assert.equal(shouldShowEntranceNotice(hostname, "https:"), true);
  });
}
for (const hostname of [
  "argboard.workers.dev",
  "localhost",
  "127.0.0.1",
  "[::1]",
  "github.io.example.test",
]) {
  test(`share button remains visible: ${hostname}`, () => {
    assert.equal(shouldShowShareButton(hostname), true);
  });
  test(`entrance notice stays hidden off Pages: ${hostname}`, () => {
    assert.equal(shouldShowEntranceNotice(hostname, "https:"), false);
  });
}
for (const [hostname, protocol] of [
  ["argboard.workers.dev", "http:"],
  ["localhost", "http:"],
  ["127.0.0.1", "http:"],
  ["", "file:"],
]) {
  test(`entrance notice stays hidden: ${protocol}//${hostname}`, () => {
    assert.equal(shouldShowEntranceNotice(hostname, protocol), false);
  });
}
