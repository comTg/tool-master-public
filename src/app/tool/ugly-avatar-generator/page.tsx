"use client";

import React, { useState, useEffect, useRef } from "react";
import { cn } from "@/lib/utils";
import * as faceShape from "@/lib/ugly-avatar-tool/face_shape.js";
import * as eyeShape from "@/lib/ugly-avatar-tool/eye_shape.js";
import * as hairLines from "@/lib/ugly-avatar-tool/hair_lines.js";
import * as mouthShape from "@/lib/ugly-avatar-tool/mouth_shape.js";

// Helper function for random number generation
function randomFromInterval(min: number, max: number) {
  // min and max included
  return Math.random() * (max - min) + min;
}

const buttonStyle = cn(
  "mt-6 sm:mt-10 w-full max-w-[200px] p-4 sm:p-5 cursor-pointer bg-transparent border-2 border-black text-black text-[15px] font-bold select-none rounded-[10px] shadow-[2px_2px_0px_0px_rgba(0,0,0,0.75)] hover:bg-black hover:text-white transition-all duration-300 active:bg-[rgb(65,65,65)] active:shadow-[1px_1px_0px_0px_rgba(0,0,0,0.75)]"
);

export default function UglyAvatarGenerator() {
  // State variables for face features
  const [faceScale, setFaceScale] = useState(1.8);
  const [computedFacePoints, setComputedFacePoints] = useState<any[]>([]);
  const [eyeRightUpper, setEyeRightUpper] = useState<any[]>([]);
  const [eyeRightLower, setEyeRightLower] = useState<any[]>([]);
  const [eyeRightCountour, setEyeRightCountour] = useState<any[]>([]);
  const [eyeLeftUpper, setEyeLeftUpper] = useState<any[]>([]);
  const [eyeLeftLower, setEyeLeftLower] = useState<any[]>([]);
  const [eyeLeftCountour, setEyeLeftCountour] = useState<any[]>([]);
  const [faceHeight, setFaceHeight] = useState(0);
  const [faceWidth, setFaceWidth] = useState(0);
  const [center, setCenter] = useState<number[]>([0, 0]);
  const [distanceBetweenEyes, setDistanceBetweenEyes] = useState(0);
  const [leftEyeOffsetX, setLeftEyeOffsetX] = useState(0);
  const [leftEyeOffsetY, setLeftEyeOffsetY] = useState(0);
  const [rightEyeOffsetX, setRightEyeOffsetX] = useState(0);
  const [rightEyeOffsetY, setRightEyeOffsetY] = useState(0);
  const [eyeHeightOffset, setEyeHeightOffset] = useState(0);
  const [leftEyeCenter, setLeftEyeCenter] = useState<number[]>([0, 0]);
  const [rightEyeCenter, setRightEyeCenter] = useState<number[]>([0, 0]);
  const [rightPupilShiftX, setRightPupilShiftX] = useState(0);
  const [rightPupilShiftY, setRightPupilShiftY] = useState(0);
  const [leftPupilShiftX, setLeftPupilShiftX] = useState(0);
  const [leftPupilShiftY, setLeftPupilShiftY] = useState(0);
  const [rightNoseCenterX, setRightNoseCenterX] = useState(0);
  const [rightNoseCenterY, setRightNoseCenterY] = useState(0);
  const [leftNoseCenterX, setLeftNoseCenterX] = useState(0);
  const [leftNoseCenterY, setLeftNoseCenterY] = useState(0);
  const [hairs, setHairs] = useState<any[]>([]);
  const [haventSleptForDays, setHaventSleptForDays] = useState(false);
  const [hairColor, setHairColor] = useState("black");
  const [dyeColorOffset, setDyeColorOffset] = useState("50%");
  const [mouthPoints, setMouthPoints] = useState<any[]>([]);
  const [showLineNose, setShowLineNose] = useState(true);

  // Refs
  const svgRef = useRef<SVGSVGElement>(null);

  // Color arrays
  const hairColors = [
    "rgb(0, 0, 0)", // Black
    "rgb(44, 34, 43)", // Dark Brown
    "rgb(80, 68, 68)", // Medium Brown
    "rgb(167, 133, 106)", // Light Brown
    "rgb(220, 208, 186)", // Blond
    "rgb(233, 236, 239)", // Platinum Blond
    "rgb(165, 42, 42)", // Red
    "rgb(145, 85, 61)", // Auburn
    "rgb(128, 128, 128)", // Grey
    "rgb(185, 55, 55)", // Fire
    "rgb(255, 192, 203)", // Pastel Pink
    "rgb(255, 105, 180)", // Bright Pink
    "rgb(230, 230, 250)", // Lavender
    "rgb(64, 224, 208)", // Turquoise
    "rgb(0, 191, 255)", // Bright Blue
    "rgb(148, 0, 211)", // Deep Purple
    "rgb(50, 205, 50)", // Lime Green
    "rgb(255, 165, 0)", // Vivid Orange
    "rgb(220, 20, 60)", // Crimson Red
    // ...and many more colors as in the original
  ];

  const backgroundColors = [
    "rgb(245, 245, 220)", // Soft Beige
    "rgb(176, 224, 230)", // Pale Blue
    "rgb(211, 211, 211)", // Light Grey
    "rgb(152, 251, 152)", // Pastel Green
    "rgb(255, 253, 208)", // Cream
    "rgb(230, 230, 250)", // Muted Lavender
    "rgb(188, 143, 143)", // Dusty Rose
    "rgb(135, 206, 235)", // Sky Blue
    "rgb(245, 255, 250)", // Mint Cream
    "rgb(245, 222, 179)", // Wheat
    // ...and many more colors as in the original
  ];

  // Function to generate a new face
  const generateFace = () => {
    const newFaceScale = 1.5 + Math.random() * 0.6;
    setFaceScale(newFaceScale);
    setHaventSleptForDays(Math.random() > 0.8);
    setShowLineNose(Math.random() > 0.5);

    // Generate face contour
    const faceResults = faceShape.generateFaceCountourPoints();
    setComputedFacePoints(faceResults.face);
    setFaceHeight(faceResults.height);
    setFaceWidth(faceResults.width);
    setCenter(faceResults.center);

    // Generate eyes
    const eyes = eyeShape.generateBothEyes(faceResults.width / 2);
    const left = eyes.left;
    const right = eyes.right;

    setEyeRightUpper(right.upper);
    setEyeRightLower(right.lower);
    setEyeRightCountour(
      right.upper.slice(10, 90).concat(right.lower.slice(10, 90).reverse())
    );

    setEyeLeftUpper(left.upper);
    setEyeLeftLower(left.lower);
    setEyeLeftCountour(
      left.upper.slice(10, 90).concat(left.lower.slice(10, 90).reverse())
    );

    // Set eye positioning
    const newDistanceBetweenEyes = randomFromInterval(
      faceResults.width / 4.5,
      faceResults.width / 4
    );
    setDistanceBetweenEyes(newDistanceBetweenEyes);

    const newEyeHeightOffset = randomFromInterval(
      faceResults.height / 8,
      faceResults.height / 6
    );
    setEyeHeightOffset(newEyeHeightOffset);

    setLeftEyeOffsetX(
      randomFromInterval(-faceResults.width / 20, faceResults.width / 10)
    );
    setLeftEyeOffsetY(
      randomFromInterval(-faceResults.height / 50, faceResults.height / 50)
    );

    setRightEyeOffsetX(
      randomFromInterval(-faceResults.width / 20, faceResults.width / 10)
    );
    setRightEyeOffsetY(
      randomFromInterval(-faceResults.height / 50, faceResults.height / 50)
    );

    setLeftEyeCenter(Array.isArray(left.center[0]) ? left.center[0] : [0, 0]);
    setRightEyeCenter(
      Array.isArray(right.center[0]) ? right.center[0] : [0, 0]
    );

    setLeftPupilShiftX(
      randomFromInterval(-faceResults.width / 20, faceResults.width / 20)
    );

    // Generate pupil shifts
    const leftInd0 = Math.floor(randomFromInterval(10, left.upper.length - 10));
    const rightInd0 = Math.floor(
      randomFromInterval(10, right.upper.length - 10)
    );
    const leftInd1 = Math.floor(randomFromInterval(10, left.upper.length - 10));
    const rightInd1 = Math.floor(
      randomFromInterval(10, right.upper.length - 10)
    );

    const leftLerp = randomFromInterval(0.2, 0.8);
    const rightLerp = randomFromInterval(0.2, 0.8);

    setLeftPupilShiftY(
      left.upper[leftInd0][1] * leftLerp +
        left.lower[leftInd1][1] * (1 - leftLerp)
    );
    setRightPupilShiftY(
      right.upper[rightInd0][1] * rightLerp +
        right.lower[rightInd1][1] * (1 - rightLerp)
    );
    setLeftPupilShiftX(
      left.upper[leftInd0][0] * leftLerp +
        left.lower[leftInd1][0] * (1 - leftLerp)
    );
    setRightPupilShiftX(
      right.upper[rightInd0][0] * rightLerp +
        right.lower[rightInd1][0] * (1 - rightLerp)
    );

    // Generate hair
    let newHairs: any[] = [];
    const numHairMethods = 4;
    const numHairLines = [];

    for (let i = 0; i < numHairMethods; i++) {
      numHairLines.push(Math.floor(randomFromInterval(0, 50)));
    }

    if (Math.random() > 0.3) {
      newHairs = [
        ...newHairs,
        ...hairLines.generateHairLines0(
          faceResults.face,
          numHairLines[0] * 1 + 10
        ),
      ];
    }

    if (Math.random() > 0.3) {
      newHairs = [
        ...newHairs,
        ...hairLines.generateHairLines1(
          faceResults.face,
          numHairLines[1] / 1.5 + 10
        ),
      ];
    }

    if (Math.random() > 0.5) {
      newHairs = [
        ...newHairs,
        ...hairLines.generateHairLines2(
          faceResults.face,
          numHairLines[2] * 3 + 10
        ),
      ];
    }

    if (Math.random() > 0.5) {
      newHairs = [
        ...newHairs,
        ...hairLines.generateHairLines3(
          faceResults.face,
          numHairLines[3] * 3 + 10
        ),
      ];
    }

    setHairs(newHairs);

    // Set nose position
    setRightNoseCenterX(
      randomFromInterval(faceResults.width / 18, faceResults.width / 12)
    );
    setRightNoseCenterY(randomFromInterval(0, faceResults.height / 5));

    setLeftNoseCenterX(
      randomFromInterval(-faceResults.width / 18, -faceResults.width / 12)
    );
    setLeftNoseCenterY(
      randomFromInterval(-faceResults.height / 30, faceResults.height / 20) +
        randomFromInterval(0, faceResults.height / 5)
    );

    // Set hair color
    if (Math.random() > 0.1) {
      // Natural hair color
      setHairColor(hairColors[Math.floor(Math.random() * 10)]);
    } else {
      // Rainbow gradient
      setHairColor("url(#rainbowGradient)");
      setDyeColorOffset(randomFromInterval(0, 100) + "%");
    }

    // Generate mouth
    const choice = Math.floor(Math.random() * 3);
    if (choice === 0) {
      setMouthPoints(
        mouthShape.generateMouthShape0(
          faceResults.face,
          faceResults.height,
          faceResults.width
        )
      );
    } else if (choice === 1) {
      setMouthPoints(
        mouthShape.generateMouthShape1(
          faceResults.face,
          faceResults.height,
          faceResults.width
        )
      );
    } else {
      setMouthPoints(
        mouthShape.generateMouthShape2(
          faceResults.face,
          faceResults.height,
          faceResults.width
        )
      );
    }
  };

  // Function to download SVG as PNG
  const downloadSVGAsPNG = () => {
    if (!svgRef.current) return;

    const svg = svgRef.current;
    const svgData = new XMLSerializer().serializeToString(svg);
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d");
    const img = document.createElement("img");

    // 导出尺寸必须固定，不能跟着屏幕走：SVG 宽度改成自适应之后，
    // 手机上 getBoundingClientRect() 只有三百多像素，用它当画布尺寸会导出一张小图。
    // viewBox 是 200×200 的坐标系，这里按 500×500 输出（与改版前一致）。
    const EXPORT_SIZE = 500;
    canvas.width = EXPORT_SIZE;
    canvas.height = EXPORT_SIZE;

    img.setAttribute(
      "src",
      "data:image/svg+xml;base64," + btoa(unescape(encodeURIComponent(svgData)))
    );

    img.onload = function () {
      if (ctx) {
        // 源 SVG 没有 width/height 属性（交给 CSS），drawImage 必须显式给目标尺寸，
        // 否则部分浏览器会按 0 或固有尺寸绘制。
        ctx.drawImage(img, 0, 0, EXPORT_SIZE, EXPORT_SIZE);
        const a = document.createElement("a");
        a.download = "ugly-face.png";
        a.href = canvas.toDataURL("image/png");
        a.click();
      }
    };
  };

  // Handle key press
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === " ") {
        generateFace();
      } else if (e.key === "s") {
        downloadSVGAsPNG();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [computedFacePoints, faceHeight, faceWidth]); // Dependencies

  // Generate face on component mount
  useEffect(() => {
    generateFace();
  }, []);

  // Helper function to render points as a string
  const renderPoints = (points: any[]) => {
    if (!points || points.length === 0) return "";
    return points.map((p) => p.join(",")).join(" ");
  };

  // Get random background color
  const backgroundColor =
    backgroundColors[Math.floor(Math.random() * backgroundColors.length)];

  // Create array of circles for eyes
  const rightEyeCircles = Array.from({ length: 10 }, (_, i) => ({
    key: `right-${i}`,
    r: Math.random() * 2 + 3.0,
    cx: rightPupilShiftX + Math.random() * 5 - 2.5,
    cy: rightPupilShiftY + Math.random() * 5 - 2.5,
    strokeWidth: 1.0 + Math.random() * 0.5,
  }));

  const leftEyeCircles = Array.from({ length: 10 }, (_, i) => ({
    key: `left-${i}`,
    r: Math.random() * 2 + 3.0,
    cx: leftPupilShiftX + Math.random() * 5 - 2.5,
    cy: leftPupilShiftY + Math.random() * 5 - 2.5,
    strokeWidth: 1.0 + Math.random() * 0.5,
  }));

  const rightNoseCircles = Array.from({ length: 10 }, (_, i) => ({
    key: `rightNose-${i}`,
    r: Math.random() * 2 + 1.0,
    cx: rightNoseCenterX + Math.random() * 4 - 2,
    cy: rightNoseCenterY + Math.random() * 4 - 2,
    strokeWidth: 1.0 + Math.random() * 0.5,
  }));

  const leftNoseCircles = Array.from({ length: 10 }, (_, i) => ({
    key: `leftNose-${i}`,
    r: Math.random() * 2 + 1.0,
    cx: leftNoseCenterX + Math.random() * 4 - 2,
    cy: leftNoseCenterY + Math.random() * 4 - 2,
    strokeWidth: 1.0 + Math.random() * 0.5,
  }));

  return (
    // 根容器按 AGENTS.md 的移动端规范：自身滚动 + 居中限宽。
    // 原本是 absolute + translate 居中、SVG 写死 500px，在 360px 窄屏下会横向溢出 90px。
    <div className="h-full min-h-0 overflow-y-auto bg-white">
      <div className="mx-auto flex w-full max-w-[540px] flex-col items-center justify-center p-2 sm:p-4 md:p-5">
      {/* viewBox 已定义坐标系，宽度交给 CSS 自适应即可，高度用 aspect-square 保持正方 */}
      <svg
        ref={svgRef}
        viewBox="-100 -100 200 200"
        xmlns="http://www.w3.org/2000/svg"
        id="face-svg"
        className="aspect-square w-full max-w-[500px] bg-white"
      >
        <defs>
          <clipPath id="leftEyeClipPath">
            <polyline points={renderPoints(eyeLeftCountour)} />
          </clipPath>
          <clipPath id="rightEyeClipPath">
            <polyline points={renderPoints(eyeRightCountour)} />
          </clipPath>

          <filter id="fuzzy">
            <feTurbulence
              id="turbulence"
              baseFrequency="0.05"
              numOctaves="3"
              type="noise"
              result="noise"
            />
            <feDisplacementMap in="SourceGraphic" in2="noise" scale="2" />
          </filter>
          <linearGradient
            id="rainbowGradient"
            x1="0%"
            y1="0%"
            x2="100%"
            y2="0%"
          >
            <stop
              offset="0%"
              style={{
                stopColor: hairColors[Math.floor(Math.random() * 10)],
                stopOpacity: 1,
              }}
            />
            <stop
              offset={dyeColorOffset}
              style={{
                stopColor:
                  hairColors[Math.floor(Math.random() * hairColors.length)],
                stopOpacity: 1,
              }}
            />
            <stop
              offset="100%"
              style={{
                stopColor:
                  hairColors[Math.floor(Math.random() * hairColors.length)],
                stopOpacity: 1,
              }}
            />
          </linearGradient>
        </defs>
        <title>That&apos;s an ugly face</title>
        <desc>CREATED BY XUAN TANG, MORE INFO AT TXSTC55.GITHUB.IO</desc>
        <rect
          x="-100"
          y="-100"
          width="100%"
          height="100%"
          fill={backgroundColor}
        />
        <polyline
          id="faceContour"
          points={renderPoints(computedFacePoints)}
          fill="#ffc9a9"
          stroke="black"
          strokeWidth={3.0 / faceScale}
          strokeLinejoin="round"
          filter="url(#fuzzy)"
        />

        {/* Right Eye Background */}
        <g
          transform={`translate(${
            center[0] + distanceBetweenEyes + rightEyeOffsetX
          } ${-(-center[1] + eyeHeightOffset + rightEyeOffsetY)})`}
        >
          <polyline
            id="rightCountour"
            points={renderPoints(eyeRightCountour)}
            fill="white"
            stroke="white"
            strokeWidth={0.0 / faceScale}
            strokeLinejoin="round"
            filter="url(#fuzzy)"
          />
        </g>

        {/* Left Eye Background */}
        <g
          transform={`translate(${-(
            center[0] +
            distanceBetweenEyes +
            leftEyeOffsetX
          )} ${-(-center[1] + eyeHeightOffset + leftEyeOffsetY)})`}
        >
          <polyline
            id="leftCountour"
            points={renderPoints(eyeLeftCountour)}
            fill="white"
            stroke="white"
            strokeWidth={0.0 / faceScale}
            strokeLinejoin="round"
            filter="url(#fuzzy)"
          />
        </g>

        {/* Right Eye */}
        <g
          transform={`translate(${
            center[0] + distanceBetweenEyes + rightEyeOffsetX
          } ${-(-center[1] + eyeHeightOffset + rightEyeOffsetY)})`}
        >
          <polyline
            id="rightUpper"
            points={renderPoints(eyeRightUpper)}
            fill="none"
            stroke="black"
            strokeWidth={(haventSleptForDays ? 5.0 : 3.0) / faceScale}
            strokeLinejoin="round"
            strokeLinecap="round"
            filter="url(#fuzzy)"
          />
          <polyline
            id="rightLower"
            points={renderPoints(eyeRightLower)}
            fill="none"
            stroke="black"
            strokeWidth={(haventSleptForDays ? 5.0 : 3.0) / faceScale}
            strokeLinejoin="round"
            strokeLinecap="round"
            filter="url(#fuzzy)"
          />
          {rightEyeCircles.map((circle) => (
            <circle
              key={circle.key}
              r={circle.r}
              cx={circle.cx}
              cy={circle.cy}
              stroke="black"
              fill="none"
              strokeWidth={circle.strokeWidth}
              filter="url(#fuzzy)"
              clipPath="url(#rightEyeClipPath)"
            />
          ))}
        </g>

        {/* Left Eye */}
        <g
          transform={`translate(${-(
            center[0] +
            distanceBetweenEyes +
            leftEyeOffsetX
          )} ${-(-center[1] + eyeHeightOffset + leftEyeOffsetY)})`}
        >
          <polyline
            id="leftUpper"
            points={renderPoints(eyeLeftUpper)}
            fill="none"
            stroke="black"
            strokeWidth={(haventSleptForDays ? 5.0 : 3.0) / faceScale}
            strokeLinejoin="round"
            filter="url(#fuzzy)"
          />
          <polyline
            id="leftLower"
            points={renderPoints(eyeLeftLower)}
            fill="none"
            stroke="black"
            strokeWidth={(haventSleptForDays ? 5.0 : 3.0) / faceScale}
            strokeLinejoin="round"
            filter="url(#fuzzy)"
          />
          {leftEyeCircles.map((circle) => (
            <circle
              key={circle.key}
              r={circle.r}
              cx={circle.cx}
              cy={circle.cy}
              stroke="black"
              fill="none"
              strokeWidth={circle.strokeWidth}
              filter="url(#fuzzy)"
              clipPath="url(#leftEyeClipPath)"
            />
          ))}
        </g>

        {/* Hairs */}
        <g id="hairs">
          {hairs.map((hair, index) => (
            <polyline
              key={`hair-${index}`}
              points={renderPoints(hair)}
              fill="none"
              stroke={hairColor}
              strokeWidth={0.5 + Math.random() * 2.5}
              strokeLinejoin="round"
              filter="url(#fuzzy)"
            />
          ))}
        </g>

        {/* Nose */}
        {!showLineNose ? (
          <g id="pointNose">
            <g id="rightNose">
              {rightNoseCircles.map((circle) => (
                <circle
                  key={circle.key}
                  r={circle.r}
                  cx={circle.cx}
                  cy={circle.cy}
                  stroke="black"
                  fill="none"
                  strokeWidth={circle.strokeWidth}
                  filter="url(#fuzzy)"
                />
              ))}
            </g>
            <g id="leftNose">
              {leftNoseCircles.map((circle) => (
                <circle
                  key={circle.key}
                  r={circle.r}
                  cx={circle.cx}
                  cy={circle.cy}
                  stroke="black"
                  fill="none"
                  strokeWidth={circle.strokeWidth}
                  filter="url(#fuzzy)"
                />
              ))}
            </g>
          </g>
        ) : (
          <g id="lineNose">
            <path
              d={`M ${leftNoseCenterX} ${leftNoseCenterY}, Q${rightNoseCenterX} ${
                rightNoseCenterY * 1.5
              },${(leftNoseCenterX + rightNoseCenterX) / 2} ${
                -eyeHeightOffset * 0.2
              }`}
              fill="none"
              stroke="black"
              strokeWidth={2.5 + Math.random() * 1.0}
              strokeLinejoin="round"
              filter="url(#fuzzy)"
            />
          </g>
        )}

        {/* Mouth */}
        <g id="mouth">
          <polyline
            points={renderPoints(mouthPoints)}
            fill="rgb(215,127,140)"
            stroke="black"
            strokeWidth={2.7 + Math.random() * 0.5}
            strokeLinejoin="round"
            filter="url(#fuzzy)"
          />
        </g>
      </svg>

      {/* Controls */}
      <div className="flex w-full flex-col items-center">
        <button
          onClick={generateFace}
          className={buttonStyle}
        >
          ANOTHER
        </button>
        <button
          onClick={downloadSVGAsPNG}
          className={buttonStyle}
        >
          DOWNLOAD
        </button>
      </div>
      </div>
    </div>
  );
}
