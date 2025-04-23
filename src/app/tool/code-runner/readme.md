## 使用iframe 实现js代码执行方案

### 1. 嵌入iframe
```
<iframe title="runner" src="" sandbox="allow-scripts allow-same-origin allow-forms "></iframe>
```

### 2. 代理console

```
      const consoleProxy = new Proxy(console, {
        get(target, prop) {
          if (typeof target[prop] === "function") {
            return (...args) => {
              try {
                window.parent.postMessage(
                  { typ: "console", prop, args },
                  "*"
                );
              } catch {
                try {
                  window.parent.postMessage(
                    {
                      typ: "console",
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
                      typ: "console",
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

```

### 3. 在iframe页面中放入js代码

```
<script type="">
{{ you_code }}
</script>

```

### 4. 给父元素发送消息

```
    <script>
      try {
        window.parent.postMessage({ typ: "ready" }, "*");
      } catch (e) {
        console.error("[Playground] Failed to post ready message", e);
      }
    </script>
```


