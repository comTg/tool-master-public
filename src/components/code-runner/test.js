function runCode() {
  const code = document.getElementById('codeInput').value;
  const workerScript = `
                self.onmessage = async function(e) {
                    let output = '';
                    const originalConsoleLog = console.log;
                    console.log = function(...args) {
                        output += args.join(' ') + '\\n';
                        originalConsoleLog.apply(console, args);
                    };
                    try {
                        // 将用户代码包装为 async 函数
                        const userCode = async () => {
                            ${code}
                        };
                        const result = await userCode();
                        self.postMessage({ result: output + (result || '') });
                    } catch (error) {
                        self.postMessage({ error: error.message });
                    } finally {
                        console.log = originalConsoleLog; // 恢复 console.log
                    }
                };
            `;
  const blob = new Blob([workerScript], { type: 'application/javascript' });
  const worker = new Worker(URL.createObjectURL(blob));
  worker.onmessage = function (e) {
    if (e.data.error) {
      document.getElementById('output').innerText = 'Error: ' + e.data.error;
    } else {
      document.getElementById('output').innerText = e.data.result || '无输出';
    }
    worker.terminate();
  };
  worker.postMessage({});
}


const onmessage = async function(e) {
  const formatOutput = (output) => {
    if (output === null) {
      return "null";
    }
    
    if (output === undefined) {
      return "undefined";
    }
    
    if (typeof output === "object") {
      // 处理DOM元素
      if (output instanceof HTMLElement) {
        return output.outerHTML;
      }
      
      try {
        return JSON.stringify(output, null, 2);
      } catch {
        return String(output);
      }
    }
    
    return String(output);
  };
  const formatArgs = (args) => {
    return args?.map(arg => formatOutput(arg)).join(" ");
  };
  let output = [];
  const originalConsoleLog = console.log;
  const originalConsoleInfo = console.info;
  const originalConsoleWarn = console.warn;
  const originalConsoleError = console.error;
  console.log = function(...args) {
      originalConsoleLog.apply(console, args);
      output.push({
        type: "log",
        content: formatArgs(args)
      })
  };
  console.info = function(...args) {
    originalConsoleInfo.apply(console, args);
    output.push({
      type: "info",
      content: formatArgs(args)
    })
  };
  console.warn = function(...args) {
    originalConsoleWarn.apply(console, args);
    output.push({
      type: "warn",
      content: formatArgs(args)
    })
  };
  console.error = function(...args) {
    originalConsoleError.apply(console, args);
    output.push({
      type: "error",
      content: formatArgs(args)
    })
  };
  try {
      // 将用户代码包装为 async 函数
      const userCode = async () => {
          //${code}
      };
      const result = await userCode();
      output.push({
        type: "log",
        content: formatArgs(result)
      })
      self.postMessage({ result: output });
  } catch (error) {
      self.postMessage({ error: error.message });
  } finally {
      console.log = originalConsoleLog; // 恢复 console.log
      console.info = originalConsoleInfo;
      console.warn = originalConsoleWarn;
      console.error = originalConsoleError;
  }
}