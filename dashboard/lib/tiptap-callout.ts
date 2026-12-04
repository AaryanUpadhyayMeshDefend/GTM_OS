import { Node, mergeAttributes } from "@tiptap/core";

export type CalloutTone = "note" | "tip" | "idea" | "warn";

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    calloutBlock: {
      setCallout: (attrs?: { tone?: CalloutTone }) => ReturnType;
      toggleCallout: (attrs?: { tone?: CalloutTone }) => ReturnType;
      unsetCallout: () => ReturnType;
    };
  }
}

export const CalloutBlock = Node.create({
  name: "calloutBlock",
  group: "block",
  content: "block+",
  defining: true,

  addAttributes() {
    return {
      tone: {
        default: "note" as CalloutTone,
        parseHTML: (element) => (element.getAttribute("data-tone") as CalloutTone) || "note",
        renderHTML: (attributes) => ({
          "data-tone": attributes.tone || "note",
        }),
      },
    };
  },

  parseHTML() {
    return [{ tag: "div[data-callout]" }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      "div",
      mergeAttributes(HTMLAttributes, {
        "data-callout": "true",
        class: "writer-callout",
      }),
      0,
    ];
  },

  addCommands() {
    return {
      setCallout:
        (attrs) =>
        ({ commands }) => {
          return commands.wrapIn(this.name, attrs);
        },
      toggleCallout:
        (attrs) =>
        ({ commands }) => {
          return commands.toggleWrap(this.name, attrs);
        },
      unsetCallout:
        () =>
        ({ commands }) => {
          return commands.lift(this.name);
        },
    };
  },
});
