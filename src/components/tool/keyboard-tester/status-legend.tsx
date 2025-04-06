"use client";


export function StatusLegend() {
  const statuses = [
    { id: "active", label: "已激活", className: "bg-white" },
    { id: "pressed", label: "按下中", className: "bg-gray-800" },
    { id: "never", label: "未使用", className: "bg-gray-700" },
  ];

  return (
      <div className="p-3 flex justify-center text-white">
        <div className="flex items-center space-x-6">
          {statuses.map((status) => (
            <div key={status.id} className="flex items-center">
              <div
                className={`w-4 h-4 mr-2 rounded ${status.className}`}
              ></div>
              <span className="text-sm">{status.label}</span>
            </div>
          ))}
        </div>
      </div>
  );
} 