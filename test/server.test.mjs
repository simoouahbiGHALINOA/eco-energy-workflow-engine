import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createApp } from "../src/server.mjs";
import { applyWorkflowTransition, createWorkflow } from "../src/workflow-engine.mjs";

const testDirectory = path.dirname(fileURLToPath(import.meta.url));

function workflow(overrides = {}) {
  return { id: "job-01", assetId: "turbine-4", kind: "maintenance", ...overrides };
}

async function startServer(t) {
  const dataDirectory = await mkdtemp(path.join(testDirectory, ".workflow-test-"));
  const server = createApp({ dataDirectory });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    await rm(dataDirectory, { recursive: true, force: true });
  });
  return `http://127.0.0.1:${server.address().port}`;
}

test("energy operations workflow advances through the allowed lifecycle immutably", () => {
  const initial = createWorkflow(workflow());
  const validated = applyWorkflowTransition(initial, { to: "validated", actor: "operator-1", note: "meter and permit checked" });
  const scheduled = applyWorkflowTransition(validated, { to: "scheduled", actor: "planner-1" });
  const executing = applyWorkflowTransition(scheduled, { to: "executing", actor: "dispatcher-1" });
  const completed = applyWorkflowTransition(executing, { to: "completed", actor: "operator-1" });

  assert.equal(initial.state, "queued");
  assert.equal(initial.events.length, 1);
  assert.equal(completed.state, "completed");
  assert.equal(completed.revision, 4);
  assert.deepEqual(completed.events.map((event) => event.to), ["queued", "validated", "scheduled", "executing", "completed"]);
  assert.deepEqual(completed, applyWorkflowTransition(executing, { to: "completed", actor: "operator-1" }));
});

test("workflow rejects invalid states, types, identifiers, and unsafe notes", () => {
  assert.throws(() => createWorkflow(workflow({ kind: "unknown" })), /kind must be one of/);
  assert.throws(() => createWorkflow(workflow({ id: "../escape" })), /id must be/);
  assert.throws(() => createWorkflow({ ...workflow(), extra: true }), /unexpected workflow field/);
  assert.throws(() => applyWorkflowTransition(createWorkflow(workflow()), { to: "executing", actor: "operator-1" }), /not allowed/);
  assert.throws(() => applyWorkflowTransition(createWorkflow(workflow()), { to: "validated", actor: "operator-1", note: "x".repeat(281) }), /at most 280/);
  assert.throws(() => applyWorkflowTransition(createWorkflow(workflow()), { to: "validated", actor: "operator-1", note: "unsafe\u0000note" }), /plain text/);
});

test("HTTP API persists workflows and rejects concurrent duplicate IDs", async (t) => {
  const baseUrl = await startServer(t);
  const post = () => fetch(`${baseUrl}/workflows`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(workflow()),
  });
  const responses = await Promise.all([post(), post()]);
  assert.deepEqual(responses.map((response) => response.status).sort(), [201, 409]);
  const listing = await fetch(`${baseUrl}/workflows`);
  assert.equal(listing.status, 200);
  assert.equal((await listing.json()).workflows.length, 1);
  assert.equal((await fetch(`${baseUrl}/health`)).status, 200);
});

test("HTTP transitions enforce the state machine and persist the audit sequence", async (t) => {
  const baseUrl = await startServer(t);
  const created = await fetch(`${baseUrl}/workflows`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(workflow()),
  });
  assert.equal(created.status, 201);

  const invalid = await fetch(`${baseUrl}/workflows/job-01/transitions`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ to: "executing", actor: "dispatcher-1" }),
  });
  assert.equal(invalid.status, 400);

  const validated = await fetch(`${baseUrl}/workflows/job-01/transitions`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ to: "validated", actor: "operator-1" }),
  });
  assert.equal(validated.status, 200);
  const record = (await (await fetch(`${baseUrl}/workflows`)).json()).workflows[0];
  assert.equal(record.state, "validated");
  assert.equal(record.revision, 1);
  assert.equal(record.events[1].sequence, 1);
});

test("HTTP API rejects malformed and oversized JSON", async (t) => {
  const baseUrl = await startServer(t);
  const malformed = await fetch(`${baseUrl}/workflows`, { method: "POST", body: "{" });
  const oversized = await fetch(`${baseUrl}/workflows`, {
    method: "POST",
    body: JSON.stringify({ ...workflow(), extra: "x".repeat(20_000) }),
  });
  assert.equal(malformed.status, 400);
  assert.equal(oversized.status, 413);
});
