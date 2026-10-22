import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { Excalidraw, convertToExcalidrawElements } from "@excalidraw/excalidraw";
import { parseMermaidToExcalidraw } from "@excalidraw/mermaid-to-excalidraw";
import "@excalidraw/excalidraw/index.css";
import "./style.css";

const mermaid = `flowchart TD
  start((Start)) --> user[User Creation]
  user --> email[Email Verification]
  email --> decision{Verification Successful?}
  decision -->|No| user
  decision -->|Yes| activation[Account Activation]
  activation --> welcome[Welcome Message]
  welcome --> end((End))`;

function App() {
  const [elements, setElements] = useState<any[]>([]);
  const [status, setStatus] = useState("Converting Mermaid…");
  useEffect(() => { (async () => {
    try {
      const skeleton = await parseMermaidToExcalidraw(mermaid, { flowchart: { curve: "basis" }, themeVariables: { fontSize: "20px" } });
      const converted = convertToExcalidrawElements(skeleton.elements as any) as any[];
      const managed = converted.map((element) => ({ ...element, customData: { jarvis: true, source: "phase0-mermaid" } }));
      setElements(managed);
      setStatus(`PASS — ${managed.length} generated elements; customData attached`);
      console.log("Phase 0 generated elements", managed);
    } catch (error) { console.error(error); setStatus(`FAIL — ${String(error)}`); }
  })(); }, []);
  return <main><header><h1>Jarvis renderer spike</h1><p>{status}</p></header><section><Excalidraw initialData={{ elements }} /></section></main>;
}
createRoot(document.getElementById("root")!).render(<React.StrictMode><App /></React.StrictMode>);
