import type { Graph } from "./types";

export const demoGraph: Graph = {
  version: 1,
  title: "User Onboarding",
  next_node: 8,
  next_edge: 8,
  nodes: [
    { id: "start", type: "start", label: "Start" },
    { id: "user_creation", type: "process", label: "User Creation" },
    { id: "email_verification", type: "process", label: "Email Verification" },
    { id: "verification_success", type: "decision", label: "Verification Successful?" },
    { id: "account_activation", type: "process", label: "Account Activation" },
    { id: "welcome_message", type: "process", label: "Welcome Message" },
    { id: "finish", type: "end", label: "End" },
  ],
  edges: [
    { id: "e1", source: "start", target: "user_creation" },
    { id: "e2", source: "user_creation", target: "email_verification" },
    { id: "e3", source: "email_verification", target: "verification_success" },
    { id: "e4", source: "verification_success", target: "user_creation", label: "No" },
    { id: "e5", source: "verification_success", target: "account_activation", label: "Yes" },
    { id: "e6", source: "account_activation", target: "welcome_message" },
    { id: "e7", source: "welcome_message", target: "finish" },
  ],
};
