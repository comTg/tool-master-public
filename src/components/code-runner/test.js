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

///////////////
// 暂时不重写setInterval

// 重写 setInterval
const originalSetInterval = setInterval;
const intervalIds = new Map(); // 存储 interval ID 和状态
setInterval = function(callback, delay) {
    pendingTasks++;
    const id = originalSetInterval(() => {
        callback();
    }, delay);
    intervalIds.set(id, true); // 标记此 interval 为活跃
    return id;
};

// 重写 clearInterval
const originalClearInterval = clearInterval;
clearInterval = function(id) {
    if (intervalIds.has(id)) {
        originalClearInterval(id);
        intervalIds.delete(id);
        pendingTasks--;
        checkCompletion();
    }
};

////////////////////

const self = {}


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

const originalConsoleLog = console.log;
const originalConsoleInfo = console.info;
const originalConsoleWarn = console.warn;
const originalConsoleError = console.error;
const originalSetTimeout = setTimeout;

console.log = function(...args) {
  originalConsoleLog.apply(console, args);
  self.postMessage({ type: "log", content: formatArgs(args) })
};
console.info = function(...args) {
  originalConsoleInfo.apply(console, args);
  self.postMessage({ type: "info", content: formatArgs(args) })
};
console.warn = function(...args) {
  originalConsoleWarn.apply(console, args);
  self.postMessage({ type: "warn", content: formatArgs(args) })
};
console.error = function(...args) {
  originalConsoleError.apply(console, args);
  self.postMessage({ type: "error", content: formatArgs(args) })
};

self.onmessage = async function(e) {

  let pendingTasks = 0;
  let checkIntervalId = null;
  setTimeout = function(callback, delay) {
    pendingTasks++;
    return originalSetTimeout(() => {
      callback();
      pendingTasks--;
      checkCompletion();
    }, delay)
  }

  const originalFetch = fetch;
  fetch = function(...args) {
      pendingTasks++;
      return originalFetch(...args).finally(() => {
          pendingTasks--;
          checkCompletion();
      });
  };


  // 检查是否所有任务完成
  function checkCompletion() {
    if (pendingTasks === 0) {
        checkIntervalId && clearInterval(checkIntervalId);
        self.postMessage({ type: 'result', content: 'completed' });
    }
  }

  checkIntervalId = setInterval(checkCompletion, 100);

  try {
      // 将用户代码包装为 async 函数
      const userCode = async () => {
          // ${code}
      };
      const result = await userCode();
      self.postMessage({ type: "log", content: formatArgs(result) })
  } catch (error) {
      self.postMessage({ error: error.message });
  } finally {
      console.log = originalConsoleLog; // 恢复 console.log
      console.info = originalConsoleInfo;
      console.warn = originalConsoleWarn;
      console.error = originalConsoleError;
      // 设置最大等待时间，避免无限挂起
      setTimeout(() => {
        if (pendingTasks > 0) {
            self.postMessage({ type: 'result', content: '[警告：部分异步任务可能未完成]' });
        }
      }, 1000 * 10); // 设置超时
  }
}
