export function renderHtml ( code: string) {
  return `
  <!doctype html>
  <html lang="en">
    <head>
      <meta charset="utf-8" />
      <meta name="viewport" content="width=device-width, initial-scale=1" />
      <script>
        const consoleProxy = new Proxy(console, {
          get(target, prop) {
            if (typeof target[prop] === "function") {
              return (...args) => {
                try {
                  window.parent.postMessage(
                    { type: "console", prop, args },
                    "*"
                  );
                } catch {
                  try {
                    window.parent.postMessage(
                      {
                        type: "console",
                        prop,
                        args: args.map((x) => {
                          try {
                            window.structuredClone(x);
                            return x;
                          } catch {
                            return { _MDNPlaySerializedObject: x.toString() };
                          }
                        }),
                      },
                      "*"
                    );
                  } catch {
                    window.parent.postMessage(
                      {
                        type: "console",
                        prop: "warn",
                        args: [
                          "[Playground] Unsupported console message (see browser console)",
                        ],
                      },
                      "*"
                    );
                  }
                }
                target[prop](...args);
              };
            }
            return target[prop];
          },
        });
  
        window.console = consoleProxy;
        window.addEventListener("error", (e) => console.log(e.error));
      </script>
      
      
    </head>
    <body>
      
      <script type="">
        ${code};
      </script>
      <script>
        try {
          window.parent.postMessage({ type: "ready" }, "*");
        } catch (e) {
          console.error("[Playground] Failed to post ready message", e);
        }
      </script>
    </body>
  </html>
  
  `
}