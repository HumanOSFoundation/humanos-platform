import assert from "node:assert/strict";
import { test } from "node:test";
import { readSignalMedia } from "../src/lib/humanitarian-signals.ts";

const rows = [{reference:"N",kind:"Need"}, {reference:"C",kind:"Offer"}, {reference:"D",kind:"Offer"}];
const image = {reference:"N",bucket:"need-evidence",object_path:"photo",mime:"image/jpeg",bytes:5};
const video = {reference:"C",bucket:"capability-evidence",object_path:"video",mime:"video/mp4",bytes:12};
const signal = new AbortController().signal;

function client(data, error = null) {
  return {rpc(name, args) {
    assert.equal(name, "humanos_signal_media");
    assert.deepEqual(args.p_references, ["N","C","D"]);
    return {abortSignal(s) {
      assert.equal(s, signal);
      return {data, error};
    }};
  }};
}

test("Separate media by reference and reject unrelated rows and documents", async () => {
  const db = client([image, video, {...image,reference:"Z"}, {...video,reference:"N"},
    {...video,mime:"application/pdf"}, {...image,bucket:"participation-documents"}]);
  const map = await readSignalMedia(db, rows, signal);
  assert.deepEqual([...map], [["N",[image]],["C",[video]],["D",[]]]);
});

test("Access errors remain distinguishable from an empty case", async () => {
  await assert.rejects(readSignalMedia(client(null, new Error("denied")), rows, signal), /denied/);
  assert.equal((await readSignalMedia({}, [], signal)).size, 0);
});
