import "./style.css";
import { api } from "./api";
import { identity, restoreFromCookie } from "./identity";
import { startRouter } from "./ui/router";
import { mountTopBar } from "./ui/top-bar";

mountTopBar(document.getElementById("top")!);
// Pick up an identity a link page created (cookie only) before any routing decision.
void restoreFromCookie(identity, () => api.sessionKey()).then(() => startRouter(document.getElementById("app")!));
