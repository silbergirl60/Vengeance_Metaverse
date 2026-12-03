import "./style.css";
import { startRouter } from "./ui/router";
import { mountTopBar } from "./ui/top-bar";

mountTopBar(document.getElementById("top")!);
startRouter(document.getElementById("app")!);
