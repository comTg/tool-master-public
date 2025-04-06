"use client";

import { cn } from "@/lib/utils";

type KeyStatus = "active" | "pressed" | "never";

interface KeyProps {
  keyCode: string;
  label: string;
  status: KeyStatus;
  width?: string;
  height?: string;
  className?: string;
}

const Key = ({ keyCode, label, status, width = "w-12", height = "h-12", className }: KeyProps) => {
  return (
    <div
      data-key={keyCode}
      className={cn(
        "flex items-center justify-center flex-shrink-0 rounded border border-gray-700 text-xs font-medium transition-colors whitespace-pre-line",
        width,
        height,
        status === "never" && "bg-gray-700 text-gray-400",
        status === "active" && "bg-white text-black",
        status === "pressed" && "bg-gray-800 text-white",
        className || "",
      )}
    >
      {label}
    </div>
  );
};

interface KeyboardDisplayProps {
  keyStatusMap: Record<string, KeyStatus>;
}

export function KeyboardDisplay({ keyStatusMap }: KeyboardDisplayProps) {
  const keyboardLayout = [
    // 第一行：功能键
    [
      { keyCode: "Escape", label: "ESC", width: "w-14", height: "h-10" },
      { keyCode: "", label: "", width: "w-8", height: "h-10" },
      { keyCode: "F1", label: "F1", width: "w-12", height: "h-10" },
      { keyCode: "F2", label: "F2", width: "w-12", height: "h-10" },
      { keyCode: "F3", label: "F3", width: "w-12", height: "h-10" },
      { keyCode: "F4", label: "F4", width: "w-12", height: "h-10" },
      { keyCode: "", label: "", width: "w-5", height: "h-10" },
      { keyCode: "F5", label: "F5", width: "w-12", height: "h-10" },
      { keyCode: "F6", label: "F6", width: "w-12", height: "h-10" },
      { keyCode: "F7", label: "F7", width: "w-12", height: "h-10" },
      { keyCode: "F8", label: "F8", width: "w-12", height: "h-10" },
      { keyCode: "", label: "", width: "w-6", height: "h-10" },
      { keyCode: "F9", label: "F9", width: "w-12", height: "h-10" },
      { keyCode: "F10", label: "F10", width: "w-12", height: "h-10" },
      { keyCode: "F11", label: "F11", width: "w-12", height: "h-10" },
      { keyCode: "F12", label: "F12", width: "w-12", height: "h-10" },
      { keyCode: "", label: "", width: "w-2.5", height: "h-10" },
      { keyCode: "PrintScreen", label: "PRTSC", width: "w-12", height: "h-10" },
      { keyCode: "ScrollLock", label: "LOCK", width: "w-12", height: "h-10" },
      { keyCode: "Pause", label: "PAUSE", width: "w-12", height: "h-10" },
    ],
    // 空行
    [
      { keyCode: "", label: "", width: "w-full", height: "h-3" },
    ],
    // 第二行：数字键
    [
      { keyCode: "Backquote", label: "~\n`", width: "w-12", height: "h-12" },
      { keyCode: "Digit1", label: "!\n1", width: "w-12", height: "h-12" },
      { keyCode: "Digit2", label: "@\n2", width: "w-12", height: "h-12" },
      { keyCode: "Digit3", label: "#\n3", width: "w-12", height: "h-12" },
      { keyCode: "Digit4", label: "$\n4", width: "w-12", height: "h-12" },
      { keyCode: "Digit5", label: "%\n5", width: "w-12", height: "h-12" },
      { keyCode: "Digit6", label: "^\n6", width: "w-12", height: "h-12" },
      { keyCode: "Digit7", label: "&\n7", width: "w-12", height: "h-12" },
      { keyCode: "Digit8", label: "*\n8", width: "w-12", height: "h-12" },
      { keyCode: "Digit9", label: "(\n9", width: "w-12", height: "h-12" },
      { keyCode: "Digit0", label: ")\n0", width: "w-12", height: "h-12" },
      { keyCode: "Minus", label: "_\n-", width: "w-12", height: "h-12" },
      { keyCode: "Equal", label: "+\n=", width: "w-12", height: "h-12" },
      { keyCode: "Backspace", label: "BACKSPACE", width: "w-24", height: "h-12" },
      { keyCode: "", label: "", width: "w-3", height: "h-12" },
      { keyCode: "Insert", label: "INS", width: "w-12", height: "h-12" },
      { keyCode: "Home", label: "HOME", width: "w-12", height: "h-12" },
      { keyCode: "PageUp", label: "PGUP", width: "w-12", height: "h-12" },
      { keyCode: "", label: "", width: "w-3", height: "h-12" },
      { keyCode: "NumLock", label: "NUM\nLOCK", width: "w-12", height: "h-12" },
      { keyCode: "NumpadDivide", label: "/", width: "w-12", height: "h-12" },
      { keyCode: "NumpadMultiply", label: "*", width: "w-12", height: "h-12" },
      { keyCode: "NumpadSubtract", label: "-", width: "w-12", height: "h-12" },
    ],
    // 第三行：第一行字母
    [
      { keyCode: "Tab", label: "TAB", width: "w-16", height: "h-12"},
      { keyCode: "KeyQ", label: "Q", width: "w-12", height: "h-12" },
      { keyCode: "KeyW", label: "W", width: "w-12", height: "h-12" },
      { keyCode: "KeyE", label: "E", width: "w-12", height: "h-12" },
      { keyCode: "KeyR", label: "R", width: "w-12", height: "h-12" },
      { keyCode: "KeyT", label: "T", width: "w-12", height: "h-12" },
      { keyCode: "KeyY", label: "Y", width: "w-12", height: "h-12" },
      { keyCode: "KeyU", label: "U", width: "w-12", height: "h-12" },
      { keyCode: "KeyI", label: "I", width: "w-12", height: "h-12" },
      { keyCode: "KeyO", label: "O", width: "w-12", height: "h-12" },
      { keyCode: "KeyP", label: "P", width: "w-12", height: "h-12" },
      { keyCode: "BracketLeft", label: "{\n[", width: "w-12", height: "h-12" },
      { keyCode: "BracketRight", label: "}\n]", width: "w-12", height: "h-12" },
      { keyCode: "Backslash", label: "|\n\\", width: "w-20", height: "h-12" },
      { keyCode: "", label: "", width: "w-3", height: "h-12" },
      { keyCode: "Delete", label: "DEL", width: "w-12", height: "h-12" },
      { keyCode: "End", label: "END", width: "w-12", height: "h-12" },
      { keyCode: "PageDown", label: "PGDN", width: "w-12", height: "h-12" },
      { keyCode: "", label: "", width: "w-3", height: "h-12" },
      { keyCode: "Numpad7", label: "7", width: "w-12", height: "h-12" },
      { keyCode: "Numpad8", label: "8", width: "w-12", height: "h-12" },
      { keyCode: "Numpad9", label: "9", width: "w-12", height: "h-12" },
      { keyCode: "", label: "", width: "w-12", height: "h-12" },
      { keyCode: "NumpadAdd", label: "+", width: "w-12", height: "h-25.5", className: "absolute right-11.5" },
    ],
    // 第四行：第二行字母
    [
      { keyCode: "CapsLock", label: "CAPS LOCK", width: "w-24", height: "h-12" },
      { keyCode: "KeyA", label: "A", width: "w-12", height: "h-12" },
      { keyCode: "KeyS", label: "S", width: "w-12", height: "h-12" },
      { keyCode: "KeyD", label: "D", width: "w-12", height: "h-12" },
      { keyCode: "KeyF", label: "F", width: "w-12", height: "h-12" },
      { keyCode: "KeyG", label: "G", width: "w-12", height: "h-12" },
      { keyCode: "KeyH", label: "H", width: "w-12", height: "h-12" },
      { keyCode: "KeyJ", label: "J", width: "w-12", height: "h-12" },
      { keyCode: "KeyK", label: "K", width: "w-12", height: "h-12" },
      { keyCode: "KeyL", label: "L", width: "w-12", height: "h-12" },
      { keyCode: "Semicolon", label: ":\n;", width: "w-12", height: "h-12" },
      { keyCode: "Quote", label: "\"\n'", width: "w-12", height: "h-12" },
      { keyCode: "Enter", label: "ENTER", width: "w-25.5", height: "h-12" },
      { keyCode: "", label: "", width: "w-3", height: "h-12" },
      { keyCode: "", label: "", width: "w-39", height: "h-12" },
      { keyCode: "", label: "", width: "w-3", height: "h-12" },
      { keyCode: "Numpad4", label: "4", width: "w-12", height: "h-12" },
      { keyCode: "Numpad5", label: "5", width: "w-12", height: "h-12" },
      { keyCode: "Numpad6", label: "6", width: "w-12", height: "h-12" },
    ],
    // 第五行：第三行字母
    [
      { keyCode: "ShiftLeft", label: "SHIFT", width: "w-31", height: "h-12" },
      { keyCode: "KeyZ", label: "Z", width: "w-12", height: "h-12" },
      { keyCode: "KeyX", label: "X", width: "w-12", height: "h-12" },
      { keyCode: "KeyC", label: "C", width: "w-12", height: "h-12" },
      { keyCode: "KeyV", label: "V", width: "w-12", height: "h-12" },
      { keyCode: "KeyB", label: "B", width: "w-12", height: "h-12" },
      { keyCode: "KeyN", label: "N", width: "w-12", height: "h-12" },
      { keyCode: "KeyM", label: "M", width: "w-12", height: "h-12" },
      { keyCode: "Comma", label: "<\n,", width: "w-12", height: "h-12" },
      { keyCode: "Period", label: ">\n.", width: "w-12", height: "h-12" },
      { keyCode: "Slash", label: "?\n/", width: "w-12", height: "h-12" },
      { keyCode: "ShiftRight", label: "SHIFT", width: "w-32", height: "h-12" },
      { keyCode: "", label: "", width: "w-3", height: "h-12" },
      { keyCode: "", label: "", width: "w-12", height: "h-12" },
      { keyCode: "ArrowUp", label: "↑", width: "w-12", height: "h-12" },
      { keyCode: "", label: "", width: "w-12", height: "h-12" },
      { keyCode: "", label: "", width: "w-3", height: "h-12" },
      { keyCode: "Numpad1", label: "1", width: "w-12", height: "h-12" },
      { keyCode: "Numpad2", label: "2", width: "w-12", height: "h-12" },
      { keyCode: "Numpad3", label: "3", width: "w-12", height: "h-12" },
      { keyCode: "", label: "", width: "w-12", height: "h-12" },
      { keyCode: "NumpadEnter", label: "ENTER", width: "w-12", height: "h-25.5", className: "absolute right-11.5" },
    ],
    // 第六行：底部控制键
    [
      { keyCode: "ControlLeft", label: "CTRL", width: "w-14", height: "h-12" },
      { keyCode: "MetaLeft", label: "OPTION", width: "w-16", height: "h-12" },
      { keyCode: "AltLeft", label: "CMD", width: "w-16", height: "h-12" },
      { keyCode: "Space", label: "", width: "w-83", height: "h-12" },
      { keyCode: "AltRight", label: "CMD", width: "w-16", height: "h-12" },
      { keyCode: "MetaRight", label: "OPTION", width: "w-16", height: "h-12" },
      { keyCode: "ContextMenu", label: "MENU", width: "w-14", height: "h-12" },
      { keyCode: "ControlRight", label: "CTRL", width: "w-14", height: "h-12" },
      { keyCode: "", label: "", width: "w-3", height: "h-12" },
      { keyCode: "ArrowLeft", label: "←", width: "w-12", height: "h-12" },
      { keyCode: "ArrowDown", label: "↓", width: "w-12", height: "h-12" },
      { keyCode: "ArrowRight", label: "→", width: "w-12", height: "h-12" },
      { keyCode: "", label: "", width: "w-3", height: "h-12" },
      { keyCode: "Numpad0", label: "0", width: "w-25.5", height: "h-12" },
      { keyCode: "NumpadDecimal", label: ".", width: "w-12", height: "h-12" },
    ],
  ];

  return (
    <div className="keyboard-display bg-gray-900 p-4 rounded-lg overflow-x-auto custom-scrollbar">
      <div className="min-w-[1050px] space-y-1.5">
        {keyboardLayout.map((row, rowIndex) => (
          <div key={rowIndex} className="flex flex-nowrap gap-1.5 relative">
            {row.map((key, keyIndex) => (
              key.keyCode ? (
                <Key
                  key={`${rowIndex}-${keyIndex}-${key.keyCode}`}
                  keyCode={key.keyCode}
                  label={key.label}
                  status={keyStatusMap[key.keyCode] || "never"}
                  width={key.width}
                  height={key.height}
                  className={key.className}
                />
              ) : (
                <div key={`spacer-${rowIndex}-${keyIndex}`} className={cn("flex-shrink-0", key.width, key.height)}></div>
              )
            ))}
          </div>
        ))}
      </div>
    </div>
  );
} 