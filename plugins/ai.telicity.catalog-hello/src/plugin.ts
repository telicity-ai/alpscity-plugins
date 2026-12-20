import { List, ListItem, reactRenderer } from "@alpscity/react";
import { createElement } from "react";

export const plugin = {
  renderer: reactRenderer,
  commands: {
    greet: () => createElement(List, {}, createElement(ListItem, { title: "Hello from Alpscity" })),
  },
};
