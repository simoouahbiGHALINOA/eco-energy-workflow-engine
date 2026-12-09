const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/;
const KINDS = new Set(["maintenance", "meter-review", "demand-response", "grid-dispatch"]);
const WORKFLOW_FIELDS = new Set(["id", "assetId", "kind"]);
const TRANSITION_FIELDS = new Set(["to", "actor", "note"]);
const TRANSITIONS = Object.freeze({
  queued: Object.freeze(["validated", "cancelled"]),
  validated: Object.freeze(["scheduled", "cancelled"]),
  scheduled: Object.freeze(["executing", "cancelled"]),
  executing: Object.freeze(["completed"]),
  completed: Object.freeze([]),
  cancelled: Object.freeze([]),
});

function requireIdentifier(value, field) {
  if (typeof value !== "string" || !ID_PATTERN.test(value)) {
    throw new TypeError(`${field} must be 1-80 safe characters`);
  }
  return value;
}

function requireOnlyFields(value, allowed, label) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError(`${label} must be an object`);
  }
  for (const field of Object.keys(value)) {
    if (!allowed.has(field)) throw new TypeError(`unexpected ${label} field: ${field}`);
  }
}

export function createWorkflow(input) {
  requireOnlyFields(input, WORKFLOW_FIELDS, "workflow");
  const id = requireIdentifier(input.id, "id");
  const assetId = requireIdentifier(input.assetId, "assetId");
  if (typeof input.kind !== "string" || !KINDS.has(input.kind)) {
    throw new TypeError(`kind must be one of: ${[...KINDS].join(", ")}`);
  }
  return {
    id,
    assetId,
    kind: input.kind,
    state: "queued",
    revision: 0,
    events: [{ sequence: 0, from: null, to: "queued", actor: "system", note: "workflow created" }],
  };
}

export function applyWorkflowTransition(workflow, input) {
  requireOnlyFields(input, TRANSITION_FIELDS, "transition");
  if (!workflow || typeof workflow !== "object" || Array.isArray(workflow)
    || !TRANSITIONS[workflow.state] || !Array.isArray(workflow.events)
    || !Number.isInteger(workflow.revision) || workflow.revision !== workflow.events.length - 1) {
    throw new TypeError("workflow record is invalid");
  }
  const to = input.to;
  if (typeof to !== "string" || !TRANSITIONS[workflow.state].includes(to)) {
    throw new RangeError(`transition from ${workflow.state} to ${String(to)} is not allowed`);
  }
  const actor = requireIdentifier(input.actor, "actor");
  const note = input.note === undefined ? "" : input.note;
  if (typeof note !== "string" || note.length > 280 || /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(note)) {
    throw new TypeError("note must be plain text of at most 280 characters");
  }
  const revision = workflow.revision + 1;
  return {
    ...workflow,
    state: to,
    revision,
    events: [
      ...workflow.events,
      {
        sequence: revision,
        from: workflow.state,
        to,
        actor,
        note: note.trim(),
      },
    ],
  };
}
