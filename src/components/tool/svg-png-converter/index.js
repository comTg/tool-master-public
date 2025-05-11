// 导入 vtracer 库中的 BinaryImageConverter 和 ColorImageConverter
import { BinaryImageConverter, ColorImageConverter } from 'vtracer';

// 定义全局变量
let runner; // 用于存储 ConverterRunner 实例
const canvas = document.getElementById('frame'); // 获取画布元素
const ctx = canvas.getContext('2d'); // 获取画布的 2D 绘图上下文
const svg = document.getElementById('svg'); // 获取 SVG 元素
const img = new Image(); // 创建一个新的 Image 对象，用于加载和显示图片
const progress = document.getElementById('progressbar'); // 获取进度条元素
const progressregion = document.getElementById('progressregion'); // 获取进度条区域元素
let mode = 'spline', clustering_mode = 'color', clustering_hierarchical = 'stacked'; // 初始化模式和聚类相关的参数

// 页面加载时隐藏画布和 SVG
canvas.style.display = 'none';
svg.style.display = 'none';

// 监听粘贴事件，用于从剪贴板粘贴图片
document.addEventListener('paste', function (e) {
    if (e.clipboardData) {
        var items = e.clipboardData.items;
        if (!items) return;

        // 直接访问数据
        for (var i = 0; i < items.length; i++) {
            if (items[i].type.indexOf("image") !== -1) {
                // 如果是图片类型
                var blob = items[i].getAsFile(); // 获取图片文件对象
                var URLObj = window.URL || window.webkitURL; // 获取 URL 对象
                var source = URLObj.createObjectURL(blob); // 创建图片对象的 URL
                setSourceAndRestart(source); // 设置图片源并重新开始处理
            }
        }
        e.preventDefault(); // 阻止默认粘贴行为
    }
});

// "导出为 SVG" 按钮的点击事件监听器
document.getElementById('export').addEventListener('click', function (e) {
    // 创建一个 Blob 对象，包含 SVG 文件的内容
    const blob = new Blob([
        `<?xml version="1.0" encoding="UTF-8"?>\n`, // XML 声明
        `<!-- Generator: visioncortex VTracer -->\n`, // 生成器信息注释
        new XMLSerializer().serializeToString(svg) // 将 SVG 元素序列化为字符串
    ], {type: 'octet/stream'}), // 设置 Blob 类型为八位字节流
    url = window.URL.createObjectURL(blob); // 创建 Blob 对象的 URL

    this.href = url; // 设置下载链接
    this.target = '_blank'; // 设置在新标签页打开

    // 设置下载的文件名，包含当前日期和时间
    this.download = 'export-' + new Date().toISOString().slice(0, 19).replace(/:/g, '').replace('T', ' ') + '.svg';
});

// 存储预设配置的数组
var presetConfigs = [
    {
        src: 'assets/samples/K1_drawing.jpg', // 图片路径
        clustering_mode: 'binary', // 聚类模式: 二值
        clustering_hierarchical: 'stacked', // 聚类层级: 堆叠
        filter_speckle: 4, // 过滤噪点大小
        color_precision: 6, // 颜色精度
        path_precision: 8, // 路径精度
        layer_difference: 16, // 图层差异
        mode: 'spline', // 模式: 样条曲线
        corner_threshold: 60, // 角点阈值
        length_threshold: 4, // 长度阈值
        splice_threshold: 45, // 拼接阈值
        source: 'https://commons.wikimedia.org/wiki/File:K1_drawing.jpg', // 图片来源
        credit: '<a href="https://commons.wikimedia.org/">Wikimedia</a>', // 版权信息
    },
    {
        src: 'assets/samples/Cityscape Sunset_DFM3-01.jpg',
        clustering_mode: 'color', // 聚类模式: 颜色
        clustering_hierarchical: 'stacked',
        filter_speckle: 4,
        color_precision: 8,
        path_precision: 8,
        layer_difference: 25,
        mode: 'spline',
        corner_threshold: 60,
        length_threshold: 4,
        splice_threshold: 45,
        source: 'https://www.vecteezy.com/vector-art/227400-beautiful-cityscape-at-sunset',
        credit: '<a href="https://www.vecteezy.com/free-vector/building">Building Vectors by Vecteezy</a>',
    },
    {
        src: 'assets/samples/Gum Tree Vector.jpg',
        clustering_mode: 'color',
        clustering_hierarchical: 'stacked',
        filter_speckle: 4,
        color_precision: 8,
        path_precision: 8,
        layer_difference: 28,
        mode: 'spline',
        corner_threshold: 60,
        length_threshold: 4,
        splice_threshold: 45,
        source: 'https://www.vecteezy.com/vector-art/172177-gum-tree-vector',
        credit: '<a href="https://www.vecteezy.com/free-vector/nature">Nature Vectors by Vecteezy</a>',
    },
    {
        src: 'assets/samples/vectorstock_31191940.png',
        clustering_mode: 'color',
        clustering_hierarchical: 'stacked',
        filter_speckle: 8,
        color_precision: 7,
        path_precision: 8,
        layer_difference: 64,
        mode: 'spline',
        corner_threshold: 60,
        length_threshold: 4,
        splice_threshold: 45,
        source: 'https://www.vectorstock.com/royalty-free-vector/dessert-poster-design-with-chocolate-cake-mousses-vector-31191940',
        credit: '<a href="https://www.vectorstock.com/royalty-free-vector/dessert-poster-design-with-chocolate-cake-mousses-vector-31191940">Vector image by VectorStock / vectorstock</a>',
    },
    {
        src: 'assets/samples/angel-luciano-LATYeZyw88c-unsplash-s.jpg',
        clustering_mode: 'color',
        clustering_hierarchical: 'stacked',
        filter_speckle: 10,
        color_precision: 8,
        path_precision: 8,
        layer_difference: 48,
        mode: 'spline',
        corner_threshold: 180,
        length_threshold: 4,
        splice_threshold: 45,
        source: 'https://unsplash.com/photos/LATYeZyw88c',
        credit: '<span>Photo by <a href="https://unsplash.com/@roaming_angel?utm_source=unsplash&amp;utm_medium=referral&amp;utm_content=creditCopyText">Angel Luciano</a> on <a href="https://unsplash.com/s/photos/dog?utm_source=unsplash&amp;utm_medium=referral&amp;utm_content=creditCopyText">Unsplash</a></span>',
    },
    {
        src: 'assets/samples/tank-unit-preview.png',
        clustering_mode: 'color',
        clustering_hierarchical: 'stacked',
        filter_speckle: 0,
        color_precision: 8,
        path_precision: 8,
        layer_difference: 0,
        mode: 'none', // 模式: 无 (不进行路径拟合)
        corner_threshold: 180,
        length_threshold: 4,
        splice_threshold: 45,
        source: 'https://opengameart.org/content/sideview-sci-fi-patreon-collection',
        credit: '<span>Artwork by <a href="https://opengameart.org/content/sideview-sci-fi-patreon-collection">Luis Zuno</a> on <a href="https://opengameart.org/">opengameart.org</a></span>',
    },
];

// 动态插入画廊项目
if (document.getElementById('galleryslider')) { // 检查画廊滑块元素是否存在
    for (let i = 0; i < presetConfigs.length; i++) {
        // 向画廊滑块添加 HTML 内容
        document.getElementById('galleryslider').innerHTML +=
        `<li>
        <div class="galleryitem uk-panel uk-flex uk-flex-center">
            <a href="#">
                <img src="${presetConfigs[i].src}" title="${presetConfigs[i].source}">
            </a>
        </div>
        </li>`;
        // 向版权信息模态框添加内容
        document.getElementById('credits-modal-content').innerHTML +=
        `<p>${presetConfigs[i].credit}</p>`;
    }
}

// 加载给定配置的函数 (不重新启动处理)
function loadConfig(config) {
    // 更新全局模式和聚类参数
    mode = config.mode;
    clustering_mode = config.clustering_mode;
    clustering_hierarchical = config.clustering_hierarchical;

    // 更新角点阈值相关的 UI 和全局变量
    globalcorner = config.corner_threshold;
    document.getElementById('cornervalue').innerHTML = globalcorner;
    document.getElementById('corner').value = globalcorner;

    // 更新长度阈值相关的 UI 和全局变量
    globallength = config.length_threshold;
    document.getElementById('lengthvalue').innerHTML = globallength;
    document.getElementById('length').value = globallength;

    // 更新拼接阈值相关的 UI 和全局变量
    globalsplice = config.splice_threshold;
    document.getElementById('splicevalue').innerHTML = globalsplice;
    document.getElementById('splice').value = globalsplice;

    // 更新过滤噪点大小相关的 UI 和全局变量
    globalfilterspeckle = config.filter_speckle;
    document.getElementById('filterspecklevalue').innerHTML = globalfilterspeckle;
    document.getElementById('filterspeckle').value = globalfilterspeckle;

    // 更新颜色精度相关的 UI 和全局变量
    globalcolorprecision = config.color_precision;
    document.getElementById('colorprecisionvalue').innerHTML = globalcolorprecision;
    document.getElementById('colorprecision').value = globalcolorprecision;

    // 更新图层差异相关的 UI 和全局变量
    globallayerdifference = config.layer_difference;
    document.getElementById('layerdifferencevalue').innerHTML = globallayerdifference;
    document.getElementById('layerdifference').value = globallayerdifference;

    // 更新路径精度相关的 UI 和全局变量
    globalpathprecision = config.path_precision;
    document.getElementById('pathprecisionvalue').innerHTML = globalpathprecision;
    document.getElementById('pathprecision').value = globalpathprecision;
}

// 从画廊选择模板
let chooseGalleryButtons = document.querySelectorAll('.galleryitem a'); // 获取所有画廊项目的链接
chooseGalleryButtons.forEach(item => {
    item.addEventListener('click', function (e) { // 为每个链接添加点击事件监听器
        // 加载预设模板配置
        let i = Array.prototype.indexOf.call(chooseGalleryButtons, item); // 获取当前点击项的索引
        if (presetConfigs.length > i) { // 检查索引是否有效
            loadConfig(presetConfigs[i]); // 加载对应的预设配置
        }

        // 设置指定的图片源并重新开始处理
        setSourceAndRestart(this.firstElementChild.src);
    });
});

// 上传按钮相关操作
var imageSelect = document.getElementById('imageSelect'), // 获取图片选择按钮
    imageInput = document.getElementById('imageInput');  // 获取图片输入框 (隐藏)
imageSelect.addEventListener('click', function (e) { // 图片选择按钮的点击事件
    imageInput.click(); // 触发隐藏的图片输入框的点击事件
    e.preventDefault(); // 阻止默认行为
});

imageInput.addEventListener('change', function (e) { // 图片输入框内容改变事件 (选择文件后)
    setSourceAndRestart(this.files[0]); // 设置图片源为选择的文件并重新开始处理
});

// 拖放功能相关操作
var drop = document.getElementById('drop'); // 获取拖放区域元素
var droptext = document.getElementById('droptext'); // 获取拖放区域的文本提示元素
drop.addEventListener('dragenter', function (e) { // 拖动文件进入拖放区域事件
    if (e.preventDefault) e.preventDefault(); // 阻止默认行为
    e.dataTransfer.dropEffect = 'copy'; // 设置拖放效果为复制
    droptext.classList.add('hovering'); // 添加高亮样式
    return false;
});

drop.addEventListener('dragleave', function (e) { // 拖动文件离开拖放区域事件
    if (e.preventDefault) e.preventDefault(); // 阻止默认行为
    e.dataTransfer.dropEffect = 'copy'; // 设置拖放效果为复制
    droptext.classList.remove('hovering'); // 移除高亮样式
    return false;
});

drop.addEventListener('dragover', function (e) { // 拖动文件在拖放区域上方事件
    if (e.preventDefault) e.preventDefault(); // 阻止默认行为
    e.dataTransfer.dropEffect = 'copy'; // 设置拖放效果为复制
    droptext.classList.add('hovering'); // 添加高亮样式 (保持高亮)
    return false;
});

drop.addEventListener('drop', function (e) { // 文件在拖放区域释放事件
    if (e.preventDefault) e.preventDefault(); // 阻止默认行为
    droptext.classList.remove('hovering'); // 移除高亮样式
    setSourceAndRestart(e.dataTransfer.files[0]); // 设置图片源为拖放的文件并重新开始处理
    return false;
});

// 从 UI 控件获取初始输入值
var globalcorner = parseInt(document.getElementById('corner').value), // 角点阈值
    globallength = parseFloat(document.getElementById('length').value), // 长度阈值
    globalsplice = parseInt(document.getElementById('splice').value), // 拼接阈值
    globalfilterspeckle = parseInt(document.getElementById('filterspeckle').value), // 过滤噪点大小
    globalcolorprecision = parseInt(document.getElementById('colorprecision').value), // 颜色精度
    globallayerdifference = parseInt(document.getElementById('layerdifference').value), // 图层差异
    globalpathprecision = parseInt(document.getElementById('pathprecision').value); // 路径精度

// 从 localStorage 加载过去的输入 (这部分代码被注释掉了)
/*
if (localStorage.VSsettings) {
    var settings = JSON.parse(localStorage.VSsettings);
    document.getElementById('cornervalue').innerHTML = document.getElementById('corner').value = globalcorner = settings.globalcorner;
    document.getElementById('lengthvalue').innerHTML = document.getElementById('length').value = globallength = settings.globallength;
    document.getElementById('splicevalue').innerHTML = document.getElementById('splice').value = globalsplice = settings.globalsplice;
}
*/

// "无" 模式按钮点击事件
document.getElementById('none').addEventListener('click', function (e) {
    mode = 'none'; // 设置模式为 "无"
    restart(); // 重新开始处理
}, false);

// "多边形" 模式按钮点击事件
document.getElementById('polygon').addEventListener('click', function (e) {
    mode = 'polygon'; // 设置模式为 "多边形"
    restart(); // 重新开始处理
}, false);

// "样条曲线" 模式按钮点击事件
document.getElementById('spline').addEventListener('click', function (e) {
    mode = 'spline'; // 设置模式为 "样条曲线"
    restart(); // 重新开始处理
}, false);

// "二值" 聚类模式按钮点击事件
document.getElementById('clustering-binary').addEventListener('click', function (e) {
    clustering_mode = 'binary'; // 设置聚类模式为 "二值"
    restart(); // 重新开始处理
}, false);

// "颜色" 聚类模式按钮点击事件
document.getElementById('clustering-color').addEventListener('click', function (e) {
    clustering_mode = 'color'; // 设置聚类模式为 "颜色"
    restart(); // 重新开始处理
}, false);

// "裁切" 聚类层级按钮点击事件
document.getElementById('clustering-cutout').addEventListener('click', function (e) {
    clustering_hierarchical = 'cutout'; // 设置聚类层级为 "裁切"
    restart(); // 重新开始处理
}, false);

// "堆叠" 聚类层级按钮点击事件
document.getElementById('clustering-stacked').addEventListener('click', function (e) {
    clustering_hierarchical = 'stacked'; // 设置聚类层级为 "堆叠"
    restart(); // 重新开始处理
}, false);

// 过滤噪点大小滑块的 change 事件
document.getElementById('filterspeckle').addEventListener('change', function (e) {
    globalfilterspeckle = parseInt(this.value); // 更新全局过滤噪点大小
    document.getElementById('filterspecklevalue').innerHTML = this.value; // 更新 UI 显示值
    restart(); // 重新开始处理
});

// 颜色精度滑块的 change 事件
document.getElementById('colorprecision').addEventListener('change', function (e) {
    globalcolorprecision = parseInt(this.value); // 更新全局颜色精度
    document.getElementById('colorprecisionvalue').innerHTML = this.value; // 更新 UI 显示值
    restart(); // 重新开始处理
});

// 图层差异滑块的 change 事件
document.getElementById('layerdifference').addEventListener('change', function (e) {
    globallayerdifference = parseInt(this.value); // 更新全局图层差异
    document.getElementById('layerdifferencevalue').innerHTML = this.value; // 更新 UI 显示值
    restart(); // 重新开始处理
});

// 角点阈值滑块的 change 事件
document.getElementById('corner').addEventListener('change', function (e) {
    globalcorner = parseInt(this.value); // 更新全局角点阈值
    document.getElementById('cornervalue').innerHTML = this.value; // 更新 UI 显示值
    restart(); // 重新开始处理
});

// 长度阈值滑块的 change 事件
document.getElementById('length').addEventListener('change', function (e) {
    globallength = parseFloat(this.value); // 更新全局长度阈值
    document.getElementById('lengthvalue').innerHTML = this.value; // 更新 UI 显示值
    restart(); // 重新开始处理
});

// 拼接阈值滑块的 change 事件
document.getElementById('splice').addEventListener('change', function (e) {
    globalsplice = parseInt(this.value); // 更新全局拼接阈值
    document.getElementById('splicevalue').innerHTML = this.value; // 更新 UI 显示值
    restart(); // 重新开始处理
});

// 路径精度滑块的 change 事件
document.getElementById('pathprecision').addEventListener('change', function (e) {
    globalpathprecision = parseInt(this.value); // 更新全局路径精度
    document.getElementById('pathprecisionvalue').innerHTML = this.value; // 更新 UI 显示值
    restart(); // 重新开始处理
});

// 在卸载页面前保存输入 (这部分代码被注释掉了)
/*
window.addEventListener('beforeunload', function () {
    localStorage.VSsettings = JSON.stringify({
        globalcorner: globalcorner,
        globallength: globallength,
        globalsplice: globalsplice,
    });
});
*/

// 设置图片源并重新开始处理的函数
function setSourceAndRestart(source) {
    // 如果 source 是 File 对象，则创建对象 URL；否则直接使用 source (假定为 URL 字符串)
    img.src = source instanceof File ? URL.createObjectURL(source) : source;
    img.onload = function () { // 图片加载完成后执行
        const width = img.naturalWidth, height = img.naturalHeight; // 获取图片的原始宽高
        // 设置 SVG 的 viewBox 以匹配图片尺寸
        svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
        // 设置画布的宽高以匹配图片尺寸
        canvas.width = img.naturalWidth;
        canvas.height = img.naturalHeight;
        // 根据图片的宽高比调整画布容器的样式，以保持宽高比并居中显示
        if (height > width) { // 如果图片高度大于宽度 (竖图)
            document.getElementById('canvas-container').style.width = '50%';
            document.getElementById('canvas-container').style.marginBottom = (height / width * 50) + '%';
        } else { // 如果图片宽度大于或等于高度 (横图或方图)
            document.getElementById('canvas-container').style.width = '';
            document.getElementById('canvas-container').style.marginBottom = (height / width * 100) + '%';
        }
        // 在画布上绘制图片
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        // 获取画布的图像数据 (虽然获取了但未使用，可能是为了触发某些内部机制或备用)
        ctx.getImageData(0, 0, canvas.width, canvas.height);
        restart(); // 重新开始处理
    }
    // 显示画布和 SVG 元素
    canvas.style.display = 'block';
    svg.style.display = 'block';
    // 隐藏上传提示文本
    droptext.style.display = 'none';
}

// 重新开始处理的函数
function restart() {
    // 更新聚类模式按钮的选中状态
    document.getElementById('clustering-binary').classList.remove('selected');
    document.getElementById('clustering-color').classList.remove('selected');
    document.getElementById('clustering-' + clustering_mode).classList.add('selected');
    // 根据聚类模式显示或隐藏颜色聚类相关的选项
    Array.from(document.getElementsByClassName('clustering-color-options')).forEach((el) => {
        el.style.display = clustering_mode == 'color' ? '' : 'none';
    });

    // 更新聚类层级按钮的选中状态
    document.getElementById('clustering-cutout').classList.remove('selected');
    document.getElementById('clustering-stacked').classList.remove('selected');
    document.getElementById('clustering-' + clustering_hierarchical).classList.add('selected');

    // 更新处理模式按钮的选中状态
    document.getElementById('none').classList.remove('selected');
    document.getElementById('polygon').classList.remove('selected');
    document.getElementById('spline').classList.remove('selected');
    document.getElementById(mode).classList.add('selected');
    // 根据处理模式显示或隐藏样条曲线相关的选项
    Array.from(document.getElementsByClassName('spline-options')).forEach((el) => {
        el.style.display = mode == 'spline' ? '' : 'none';
    });

    // 如果没有图片源，则不进行处理
    if (!img.src) {
        return;
    }
    // 清空 SVG 元素中的所有子节点
    while (svg.firstChild) {
        svg.removeChild(svg.firstChild);
    }
    // 清空画布
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    // 重新在画布上绘制图片 (用于后续处理)
    ctx.drawImage(img, 0, 0);
    // 构建转换器参数对象
    let converter_params = JSON.stringify({
        'canvas_id': canvas.id, // 画布元素的 ID
        'svg_id': svg.id, // SVG 元素的 ID
        'mode': mode, // 处理模式
        'clustering_mode': clustering_mode, // 聚类模式
        'hierarchical': clustering_hierarchical, // 聚类层级
        'corner_threshold': deg2rad(globalcorner), // 角点阈值 (弧度)
        'length_threshold': globallength, // 长度阈值
        'max_iterations': 10, // 最大迭代次数 (用于路径优化)
        'splice_threshold': deg2rad(globalsplice), // 拼接阈值 (弧度)
        'filter_speckle': globalfilterspeckle*globalfilterspeckle, // 过滤噪点大小 (vtracer 内部使用面积，所以这里平方)
        'color_precision': 8-globalcolorprecision, // 颜色精度 (vtracer 内部数值与 UI 相反)
        'layer_difference': globallayerdifference, // 图层差异
        'path_precision': globalpathprecision, // 路径精度
    });
    // 如果已存在 runner 实例，则停止它
    if (runner) {
        runner.stop();
    }
    // 创建新的 ConverterRunner 实例
    runner = new ConverterRunner(converter_params);
    // 重置进度条
    progress.value = 0;
    // 显示进度条区域
    progressregion.style.display = 'block';
    // 开始运行转换器
    runner.run();
}

// 将角度转换为弧度的辅助函数
function deg2rad(deg) {
    return deg/180*3.141592654; // PI 的近似值
}

// ConverterRunner 类，用于管理图像转换过程
class ConverterRunner {
    constructor (converter_params) {
        // 根据聚类模式选择并创建相应的转换器实例
        this.converter =
            clustering_mode == 'color' ?
                ColorImageConverter.new_with_string(converter_params): // 颜色图像转换器
                BinaryImageConverter.new_with_string(converter_params); // 二值图像转换器
        this.converter.init(); // 初始化转换器
        this.stopped = false; // 标记转换过程是否已停止
        // 根据聚类模式设置 SVG 背景和画布的显示状态
        if (clustering_mode == 'binary') { // 二值模式下
            svg.style.background = '#fff'; // SVG 背景设为白色
            canvas.style.display = 'none'; // 隐藏原始图像画布
        } else { // 颜色模式下
            svg.style.background = ''; // SVG 背景透明
            canvas.style.display = ''; // 显示原始图像画布 (可能会在处理过程中逐渐隐藏)
        }
        canvas.style.opacity = ''; // 重置画布透明度
    }

    // 运行转换过程的函数
    run () {
        const This = this; // 保存 this 上下文
        setTimeout(function tick () { // 使用 setTimeout 实现异步非阻塞处理
            if (!This.stopped) { // 如果转换未停止
                let done = false; // 标记当前 tick 是否完成所有处理步骤
                const startTick = performance.now(); // 记录当前 tick 开始时间
                // 循环执行转换器的 tick 方法，直到 tick 方法返回 true (表示完成一步)
                // 或者当前 tick 执行时间超过 25 毫秒 (避免阻塞 UI)
                while (!(done = This.converter.tick()) &&
                    performance.now() - startTick < 25) {
                }
                // 更新进度条的值
                progress.value = This.converter.progress();
                // 根据进度调整画布的显示和透明度
                if (progress.value >= 50) { // 进度超过 50% 时隐藏画布
                    canvas.style.display = 'none';
                } else { // 进度小于 50% 时，逐渐降低画布透明度
                    canvas.style.opacity = (50 - progress.value) / 25;
                }
                // 如果进度达到最大值，隐藏进度条区域并重置进度条值
                if (progress.value >= progress.max) {
                    progressregion.style.display = 'none';
                    progress.value = 0;
                }
                // 如果转换未完成，则设置下一个 tick
                if (!done) {
                    setTimeout(tick, 1); // 1 毫秒后执行下一个 tick
                }
            }
        }, 1); // 1 毫秒后开始第一个 tick
    }

    // 停止转换过程的函数
    stop () {
        this.stopped = true; // 标记转换已停止
        this.converter.free(); // 释放转换器占用的资源
    }
}