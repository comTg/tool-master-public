// 首页价值点：4 张特性卡，凸显免费 / 隐私 / 即用 / PWA。Server Component。
import { Gift, ShieldCheck, Zap, Download } from "lucide-react";

const features = [
  { icon: Gift, title: "完全免费", desc: "20+ 工具全部免费使用，无需注册登录" },
  { icon: ShieldCheck, title: "隐私安全", desc: "绝大多数处理在浏览器本地完成，文件不上传" },
  { icon: Zap, title: "即开即用", desc: "无需安装，打开网页即可使用" },
  { icon: Download, title: "支持 PWA", desc: "可安装到桌面，像原生应用一样使用" },
];

export default function HomeFeatures() {
  return (
    <section className="mx-auto max-w-[1200px] px-4 py-12">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {features.map((f) => (
          <div
            key={f.title}
            className="rounded-xl border border-border bg-card p-5 transition hover:shadow-md"
          >
            <div className="mb-3 inline-flex h-10 w-10 items-center justify-center rounded-lg bg-primary/10 text-primary">
              <f.icon className="h-5 w-5" />
            </div>
            <h3 className="font-semibold">{f.title}</h3>
            <p className="mt-1 text-sm text-muted-foreground">{f.desc}</p>
          </div>
        ))}
      </div>
    </section>
  );
}
