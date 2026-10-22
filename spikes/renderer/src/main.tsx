import React, { useCallback, useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import { CaptureUpdateAction, Excalidraw, convertToExcalidrawElements } from "@excalidraw/excalidraw";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { parseMermaidToExcalidraw } from "@excalidraw/mermaid-to-excalidraw";
import "@excalidraw/excalidraw/index.css";
import "./style.css";

type Layout = "TD" | "LR";
const graphDefinition = (layout: Layout, arabic = false) => `flowchart ${layout}
  start((Start)) --> user[${arabic ? "إنشاء المستخدم" : "User Creation"}]
  user --> email[Email Verification]
  email --> decision{Verification Successful?}
  decision -->|No| user
  decision -->|Yes| activation[Account Activation]
  activation --> welcome[Welcome Message]
  welcome --> finish((End))`;
const stabilize = (converted: ExcalidrawElement[], skeleton: any[]): ExcalidrawElement[] => {
  const oldToNew = new Map<string, string>();
  const shapes = converted.filter((e) => ["ellipse", "rectangle", "diamond"].includes(e.type));
  const arrows = converted.filter((e) => e.type === "arrow");
  const shapeSkeleton = skeleton.filter((e) => ["ellipse", "rectangle", "diamond"].includes(e.type));
  const arrowSkeleton = skeleton.filter((e) => e.type === "arrow");
  shapes.forEach((element, index) => { const nodeId = shapeSkeleton[index]?.id; if (nodeId) oldToNew.set(element.id, `jv-node-${nodeId}`); });
  arrows.forEach((element, index) => { const edgeId = arrowSkeleton[index]?.id; if (edgeId) oldToNew.set(element.id, `jv-edge-${edgeId}`); });
  return converted.map((rawElement) => {
    const element: any = rawElement;
    const id = oldToNew.get(element.id) ?? element.id;
    const containerId = element.containerId ? (oldToNew.get(element.containerId) ?? element.containerId) : element.containerId;
    const startBinding = element.startBinding ? { ...element.startBinding, elementId: oldToNew.get(element.startBinding.elementId) ?? element.startBinding.elementId } : element.startBinding;
    const endBinding = element.endBinding ? { ...element.endBinding, elementId: oldToNew.get(element.endBinding.elementId) ?? element.endBinding.elementId } : element.endBinding;
    const boundElements = element.boundElements?.map((binding: any) => ({ ...binding, id: oldToNew.get(binding.id) ?? binding.id }));
    const nodeId = id.startsWith("jv-node-") ? id.slice("jv-node-".length) : undefined;
    const edgeId = id.startsWith("jv-edge-") ? id.slice("jv-edge-".length) : undefined;
    return { ...element, id, ...(containerId ? { containerId } : {}), ...(startBinding ? { startBinding } : {}), ...(endBinding ? { endBinding } : {}), boundElements: boundElements ?? null, customData: { jarvis: true, source: "phase0-mermaid", ...(nodeId ? { nodeId } : {}), ...(edgeId ? { edgeId } : {}) } } as ExcalidrawElement;
  });
};

function App() {
  const [api, setApi] = useState<ExcalidrawImperativeAPI | null>(null);
  const [scene, setScene] = useState<ExcalidrawElement[]>([]);
  const [layout, setLayout] = useState<Layout>("TD");
  const [status, setStatus] = useState("Ready for Phase 0 browser validation");
  const jarvisElements = useMemo(() => scene.filter((e) => e.customData?.jarvis === true), [scene]);
  const manualElements = useMemo(() => scene.filter((e) => e.customData?.jarvis !== true), [scene]);

  const generate = useCallback(async (nextLayout = layout, arabic = false) => {
    try {
      const skeleton = await parseMermaidToExcalidraw(graphDefinition(nextLayout, arabic), { flowchart: { curve: "basis" }, themeVariables: { fontSize: "20px" } });
      (window as any).__jarvisSpikeSkeleton = skeleton.elements;
      const converted = convertToExcalidrawElements(skeleton.elements as any) as ExcalidrawElement[];
      const managed = stabilize(converted, skeleton.elements as any[]);
      const preserved = (api?.getSceneElements() ?? scene).filter((e) => e.customData?.jarvis !== true);
      const next = [...preserved, ...managed];
      setScene(next);
      api?.updateScene({ elements: next, captureUpdate: CaptureUpdateAction.NEVER });
      setStatus(`${arabic ? "Arabic test" : "Jarvis diagram"} generated (${nextLayout})`);
      console.log("Phase 0 managed elements", managed);
    } catch (error) { console.error(error); setStatus(`Conversion failed: ${String(error)}`); }
  }, [api, layout, scene]);

  useEffect(() => { if (api) void generate(layout); }, [api]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    (window as any).__jarvisSpike = {
      getScene: () => api?.getSceneElementsIncludingDeleted() ?? [],
      generate: (nextLayout: Layout = layout, arabic = false) => generate(nextLayout, arabic),
      clearAI,
      addManualClone: () => {
        const current = api?.getSceneElements() ?? [];
        const source = current.find((e) => e.type === "rectangle");
        if (!source || !api) return null;
        const manual = { ...source, id: "manual-test-rectangle", x: source.x + 500, y: source.y + 40, customData: undefined, version: source.version + 1 };
        const next = [...current, manual];
        api.updateScene({ elements: next, captureUpdate: CaptureUpdateAction.IMMEDIATELY });
        return manual;
      },
      addManualBoundArrow: () => {
        const current = api?.getSceneElements() ?? [];
        const source = current.find((e) => e.type === "arrow");
        if (!source || !api) return null;
        const arrow = { ...source, id: "manual-test-arrow", x: source.x + 500, y: source.y, customData: undefined, version: source.version + 1 };
        const next = [...current, arrow];
        api.updateScene({ elements: next, captureUpdate: CaptureUpdateAction.IMMEDIATELY });
        return arrow;
      },
    };
  }, [api, generate, layout]);
  const clearAI = () => {
    const preserved = (api?.getSceneElements() ?? scene).filter((e) => e.customData?.jarvis !== true);
    setScene(preserved); api?.updateScene({ elements: preserved, captureUpdate: CaptureUpdateAction.NEVER }); setStatus("AI elements cleared; manual elements preserved");
  };
  const toggleLayout = () => { const next = layout === "TD" ? "LR" : "TD"; setLayout(next); void generate(next); };

  return <main><header>
    <h1>Jarvis renderer spike — Phase 0 validation panel</h1><p>{status}</p>
    <div className="controls">
      <button onClick={() => void generate()}>Generate Jarvis Diagram</button>
      <button onClick={() => void generate()}>Regenerate Jarvis Diagram</button>
      <button onClick={toggleLayout}>Switch TD / LR (now {layout})</button>
      <button onClick={() => void generate(layout, true)}>Add Arabic Test Diagram</button>
      <button onClick={clearAI}>Clear AI Elements</button>
      <button onClick={() => console.log("Phase 0 scene", api?.getSceneElementsIncludingDeleted() ?? scene)}>Log Scene Elements</button>
    </div>
    <div className="metrics"><span>AI element count: <b>{jarvisElements.length}</b></span><span>Manual element count: <b>{manualElements.length}</b></span><span>Current layout: <b>{layout}</b></span><span>customData count: <b>{jarvisElements.filter((e) => e.customData?.jarvis === true).length}</b></span></div>
  </header><section><Excalidraw initialData={{ elements: [] }} excalidrawAPI={setApi} onChange={(elements) => setScene(elements as ExcalidrawElement[])} /></section></main>;
}
createRoot(document.getElementById("root")!).render(<React.StrictMode><App /></React.StrictMode>);
