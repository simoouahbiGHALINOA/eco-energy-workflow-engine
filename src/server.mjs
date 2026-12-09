import { createServer } from "node:http";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { applyWorkflowTransition, createWorkflow } from "./workflow-engine.mjs";

const port = Number(process.env.PORT ?? 4174);
const MAX_BODY_BYTES = 16 * 1024;
const DEFAULT_DATA_DIRECTORY = path.resolve(process.env.ECO_DATA_DIR ?? ".data");

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function readJsonBody(request) {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of request) {
    bytes += chunk.length;
    if (bytes > MAX_BODY_BYTES) throw new HttpError(413, "request body is too large");
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new HttpError(400, "request body must be valid JSON");
  }
}

async function loadWorkflows(dataDirectory) {
  await mkdir(dataDirectory, { recursive: true });
  const file = path.join(dataDirectory, "workflows.json");
  try {
    const records = JSON.parse(await readFile(file, "utf8"));
    if (!Array.isArray(records)) throw new Error("workflow data must be an array");
    return records;
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
}

async function saveWorkflows(dataDirectory, records) {
  await mkdir(dataDirectory, { recursive: true });
  const file = path.join(dataDirectory, "workflows.json");
  const temporaryFile = `${file}.tmp`;
  try {
    await writeFile(temporaryFile, JSON.stringify(records, null, 2), "utf8");
    await rename(temporaryFile, file);
  } catch (error) {
    await rm(temporaryFile, { force: true });
    throw error;
  }
}

function send(response, status, body) {
  response.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(body));
}

export function createApp({ dataDirectory = DEFAULT_DATA_DIRECTORY } = {}) {
  const directory = path.resolve(dataDirectory);
  let writeQueue = Promise.resolve();

  async function serializeWrite(operation) {
    const result = writeQueue.then(operation, operation);
    writeQueue = result.then(() => undefined, () => undefined);
    return result;
  }

  return createServer(async (request, response) => {
    try {
      if (request.method === "GET" && request.url === "/health") {
        return send(response, 200, { status: "ok", service: "eco-energy-workflow-engine" });
      }

      if (request.method === "GET" && request.url === "/workflows") {
        const workflows = await loadWorkflows(directory);
        return send(response, 200, { workflows });
      }

      if (request.method === "POST" && request.url === "/workflows") {
        const input = await readJsonBody(request);
        const workflow = createWorkflow(input);
        return await serializeWrite(async () => {
          const records = await loadWorkflows(directory);
          if (records.some((record) => record.id === workflow.id)) {
            return send(response, 409, { error: "workflow id already exists" });
          }
          records.push(workflow);
          await saveWorkflows(directory, records);
          return send(response, 201, workflow);
        });
      }

      const transitionMatch = request.method === "POST"
        ? /^\/workflows\/([^/]+)\/transitions$/.exec(request.url ?? "")
        : null;
      if (transitionMatch) {
        let id;
        try {
          id = decodeURIComponent(transitionMatch[1]);
        } catch {
          throw new HttpError(400, "workflow id is not valid URL encoding");
        }
        const transition = await readJsonBody(request);
        return await serializeWrite(async () => {
          const records = await loadWorkflows(directory);
          const index = records.findIndex((record) => record.id === id);
          if (index < 0) return send(response, 404, { error: "workflow not found" });
          const updated = applyWorkflowTransition(records[index], transition);
          records[index] = updated;
          await saveWorkflows(directory, records);
          return send(response, 200, updated);
        });
      }

      return send(response, 404, { error: "not found" });
    } catch (error) {
      if (!response.headersSent) {
        const status = error instanceof HttpError ? error.status : error instanceof TypeError || error instanceof RangeError ? 400 : 500;
        send(response, status, { error: error instanceof Error ? error.message : "request failed" });
      }
    }
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  createApp().listen(port, "127.0.0.1", () => {
    console.log(`eco-energy-workflow-engine listening on http://127.0.0.1:${port}`);
  });
}
