import JSZip from "jszip";
import init, { decompile_file } from "../pkg/rbxm_rbxl_decompiler.js";
import "./style.css";

const $ = (id) => document.getElementById(id);
const input = $("file-input");
const dropZone = $("drop-zone");
const processButton = $("process-button");
const status = $("status");
const selectedFile = $("selected-file");
let currentFile = null;
let wasmReady = false;
const safeMode = $("safe-mode");
const safeModeWarning = $("safe-mode-warning");
const safeModeControl = safeMode.closest(".safe-mode-control");
const MAX_SAFE_BYTES = 512 * 1024 * 1024;

function updateSafeModeUI() {
  const enabled = safeMode.checked;
  safeModeControl.classList.toggle("enabled", enabled);
  safeModeWarning.classList.toggle("hidden", enabled);
  if (currentFile) {
    processButton.disabled = !wasmReady || (enabled && currentFile.size > MAX_SAFE_BYTES);
    if (currentFile.size > MAX_SAFE_BYTES && enabled) {
      setStatus("This file exceeds the 512 MB Safe Mode limit. Turn Safe Mode off to continue.", "error");
    } else {
      setStatus(enabled
        ? "Safe Mode is on. Files are limited to 512 MB."
        : "Safe Mode is off. Large files may exhaust browser memory.");
    }
  }
}
safeMode.addEventListener("change", updateSafeModeUI);
updateSafeModeUI();

function setStatus(message, kind = "") {
  status.textContent = message;
  status.className = ("status " + kind).trim();
}
function formatSize(bytes) {
  if (bytes < 1024) return bytes + " B";
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + " KB";
  return (bytes / (1024 * 1024)).toFixed(1) + " MB";
}
function chooseFile(file) {
  if (!file) return;
  if (!/\.(rbxm|rbxl)$/i.test(file.name)) {
    currentFile = null; selectedFile.classList.add("hidden"); processButton.disabled = true;
    setStatus("That file type isn't supported. Choose .rbxm or .rbxl.", "error"); return;
  }
  currentFile = file;
  $("file-name").textContent = file.name;
  $("file-size").textContent = formatSize(file.size);
  selectedFile.classList.remove("hidden");
  processButton.disabled = !wasmReady || (safeMode.checked && file.size > MAX_SAFE_BYTES);
  if (safeMode.checked && file.size > MAX_SAFE_BYTES) {
    setStatus("This file exceeds the 512 MB Safe Mode limit. Turn Safe Mode off to continue.", "error");
  } else {
    setStatus(safeMode.checked
      ? "Safe Mode is on. Files are limited to 512 MB."
      : "Safe Mode is off. Large files may exhaust browser memory.");
  }
}
dropZone.addEventListener("click", () => input.click());
input.addEventListener("change", () => chooseFile(input.files?.[0]));
$("remove-file").addEventListener("click", () => {
  currentFile = null; input.value = ""; selectedFile.classList.add("hidden");
  processButton.disabled = true; setStatus("Choose a file to begin.");
});
for (const eventName of ["dragenter", "dragover"]) dropZone.addEventListener(eventName, (event) => {
  event.preventDefault(); dropZone.classList.add("dragging");
});
for (const eventName of ["dragleave", "drop"]) dropZone.addEventListener(eventName, (event) => {
  event.preventDefault(); dropZone.classList.remove("dragging");
});
dropZone.addEventListener("drop", (event) => chooseFile(event.dataTransfer?.files?.[0]));

async function decodeBase64ToBlob(base64) {
  const binary = atob(base64);
  const chunks = [];
  const size = 1024 * 1024;
  for (let offset = 0; offset < binary.length; offset += size) {
    const slice = binary.slice(offset, offset + size);
    const bytes = new Uint8Array(slice.length);
    for (let i = 0; i < slice.length; i++) bytes[i] = slice.charCodeAt(i);
    chunks.push(bytes);
  }
  return new Blob(chunks);
}
function setProgress(percent) {
  $("progress-wrap").classList.remove("hidden");
  $("progress-bar").style.width = percent + "%";
}
processButton.addEventListener("click", async () => {
  if (!currentFile || !wasmReady) return;
  if (safeMode.checked && currentFile.size > MAX_SAFE_BYTES) {
    setStatus("This file exceeds the 512 MB Safe Mode limit. Turn Safe Mode off to continue.", "error");
    return;
  }
  processButton.disabled = true;
  setProgress(8); setStatus("Reading the selected file...");
  try {
    const bytes = new Uint8Array(await currentFile.arrayBuffer());
    setProgress(22); setStatus("Parsing Roblox binary data and rebuilding the hierarchy...");
    await new Promise((resolve) => setTimeout(resolve, 30));
    const result = decompile_file(bytes, currentFile.name);
    setProgress(70);
    setStatus("Building ZIP: " + result.instance_count.toLocaleString() + " instances, " + result.script_count.toLocaleString() + " scripts...");
    const zip = new JSZip();
    for (const entry of result.files) {
      if (entry.encoding === "base64") zip.file(entry.path, await decodeBase64ToBlob(entry.content));
      else zip.file(entry.path, entry.content);
    }
    const blob = await zip.generateAsync(
      { type: "blob", compression: "DEFLATE", compressionOptions: { level: 6 } },
      (metadata) => setProgress(70 + Math.round(metadata.percent * 0.28))
    );
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = currentFile.name.replace(/\.(rbxm|rbxl)$/i, "") + "_decompiled.zip";
    document.body.appendChild(anchor); anchor.click(); anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    setProgress(100);
    const notices = result.warnings.length;
    setStatus("ZIP created. " + result.instance_count.toLocaleString() + " instances, " + result.script_count.toLocaleString() + " readable scripts" + (notices ? ", " + notices + " notices in the console" : "") + ".", "success");
    if (notices) console.warn("RBXDecompiler notices:", result.warnings);
  } catch (error) {
    console.error(error);
    setStatus(error?.message || "Decompilation failed. Check the file and try again.", "error");
    $("progress-wrap").classList.add("hidden");
  } finally {
    processButton.disabled = !currentFile || (safeMode.checked && currentFile.size > MAX_SAFE_BYTES);
  }
});
async function start() {
  try {
    await init();
    wasmReady = true;
    processButton.disabled = !currentFile || (!safeMode.checked && currentFile.size > MAX_SAFE_BYTES);
    setStatus(currentFile ? (safeMode.checked ? "Safe Mode is on. Files are limited to 512 MB." : "Safe Mode is off. Large files may exhaust browser memory.") : "Choose a file to begin.");
  } catch (error) {
    console.error(error);
    setStatus("The WebAssembly engine could not load. Refresh the page or check the deployment build.", "error");
  }
}
start();
