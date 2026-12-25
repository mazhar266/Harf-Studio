import { createIndexedDbStore } from "@harf/project";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import { CannotOpen } from "./components/CannotOpen.tsx";
import { Studio } from "./studio.ts";
import "./styles.css";

const container = document.getElementById("root");
if (!container) throw new Error("index.html has no #root element");
const root = createRoot(container);

try {
  const studio = await Studio.open(createIndexedDbStore());
  // Asks the browser not to evict artwork when the disk fills up.
  void navigator.storage?.persist?.().catch(() => undefined);
  root.render(
    <StrictMode>
      <App studio={studio} />
    </StrictMode>,
  );
} catch (error) {
  root.render(<CannotOpen error={error} />);
}
