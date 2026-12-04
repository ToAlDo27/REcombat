import { createRoot } from "react-dom/client"
import { ConditionWindow } from "./ConditionWindow"
import "./style.css"
import "./interface.css"
import "./conditions.css"
import "./condition-window.css"

createRoot(document.getElementById("root")!).render(<ConditionWindow />)
