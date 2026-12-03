import React, { useEffect, useRef } from 'react';
import { renderWhiteboardShapesToCanvas, WhiteboardShape } from '../utils/whiteboardSync';

interface WhiteboardPreviewCanvasProps {
  shapes: WhiteboardShape[];
  width?: number;
  height?: number;
  className?: string;
}

export default function WhiteboardPreviewCanvas({
  shapes,
  width = 640,
  height = 360,
  className,
}: WhiteboardPreviewCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    renderWhiteboardShapesToCanvas(canvas, shapes, width, height, Math.round(Math.min(width, height) * 0.06));
  }, [shapes, width, height]);

  return (
    <canvas
      ref={canvasRef}
      className={className}
    />
  );
}
