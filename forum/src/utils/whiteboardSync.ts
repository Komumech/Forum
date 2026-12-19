import { deleteDoc, doc, setDoc } from 'firebase/firestore';
import { db } from '../firebase';

export type WhiteboardSavePolicy = 'host_only' | 'all_participants';

export interface WhiteboardPoint {
  x: number;
  y: number;
}

export interface WhiteboardShape {
  id: string;
  type: 'pencil' | 'line' | 'rect' | 'circle' | 'text' | 'eraser';
  points: WhiteboardPoint[];
  color: string;
  width: number;
  text?: string;
}

export interface SavedWhiteboardDoc {
  id: string;
  roomId: string;
  meetingTitle: string;
  hostId?: string;
  hostName?: string;
  shapes: WhiteboardShape[];
  shapeCount: number;
  policy: WhiteboardSavePolicy;
  updatedAtMs: number;
  thumbnailDataUrl?: string;
}

export interface WhiteboardTabDoc {
  id: string;
  roomId: string;
  title: string;
  order: number;
  shapes: WhiteboardShape[];
  shapeCount: number;
  createdAtMs: number;
  updatedAtMs: number;
  createdBy?: string;
}

export function sanitizeWhiteboardShapes(shapes: WhiteboardShape[]): WhiteboardShape[] {
  if (!Array.isArray(shapes)) return [];
  return shapes.slice(-600).map((s) => ({
    id: String(s.id || '').slice(0, 80),
    type: (['pencil', 'line', 'rect', 'circle', 'text', 'eraser'].includes(s.type) ? s.type : 'pencil') as WhiteboardShape['type'],
    points: Array.isArray(s.points)
      ? s.points.slice(0, 450).map((pt) => ({
          x: Math.round(Number(pt?.x || 0) * 10) / 10,
          y: Math.round(Number(pt?.y || 0) * 10) / 10,
        }))
      : [],
    color: String(s.color || '#1f1f1f').slice(0, 32),
    width: Math.max(1, Math.min(40, Number(s.width || 3))),
    ...(s.text !== undefined ? { text: String(s.text).slice(0, 500) } : {}),
  }));
}

export function renderWhiteboardShapesToCanvas(
  canvas: HTMLCanvasElement,
  shapes: WhiteboardShape[],
  targetWidth: number,
  targetHeight: number,
  padding = 24
): void {
  canvas.width = targetWidth;
  canvas.height = targetHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.clearRect(0, 0, targetWidth, targetHeight);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, targetWidth, targetHeight);

  if (!shapes || shapes.length === 0) return;

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  shapes.forEach((s) => {
    s.points?.forEach((p) => {
      if (Number.isFinite(p.x) && Number.isFinite(p.y)) {
        minX = Math.min(minX, p.x);
        minY = Math.min(minY, p.y);
        maxX = Math.max(maxX, p.x);
        maxY = Math.max(maxY, p.y);
      }
    });
  });

  if (!Number.isFinite(minX) || !Number.isFinite(minY)) return;

  const srcW = Math.max(240, maxX - minX + 40);
  const srcH = Math.max(160, maxY - minY + 40);
  const availW = Math.max(40, targetWidth - padding * 2);
  const availH = Math.max(40, targetHeight - padding * 2);
  const scale = Math.min(availW / srcW, availH / srcH, 1.5);

  const offsetX = padding + (availW - srcW * scale) / 2 - (minX - 20) * scale;
  const offsetY = padding + (availH - srcH * scale) / 2 - (minY - 20) * scale;

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  shapes.forEach((shape) => {
    ctx.beginPath();
    const isEraser = shape.type === 'eraser';
    ctx.strokeStyle = isEraser ? '#ffffff' : shape.color || '#1f1f1f';
    ctx.lineWidth = Math.max(1, (isEraser ? shape.width * 4 : shape.width) * scale);

    if (shape.type === 'pencil' || isEraser) {
      if (shape.points.length < 2) {
        if (shape.points.length === 1) {
          ctx.fillStyle = isEraser ? '#ffffff' : shape.color || '#1f1f1f';
          ctx.arc(
            shape.points[0].x * scale + offsetX,
            shape.points[0].y * scale + offsetY,
            Math.max(1, (shape.width / 2) * scale),
            0,
            Math.PI * 2
          );
          ctx.fill();
        }
        return;
      }
      ctx.moveTo(shape.points[0].x * scale + offsetX, shape.points[0].y * scale + offsetY);
      for (let i = 1; i < shape.points.length; i++) {
        ctx.lineTo(shape.points[i].x * scale + offsetX, shape.points[i].y * scale + offsetY);
      }
      ctx.stroke();
    } else if (shape.type === 'line' && shape.points.length >= 2) {
      const start = shape.points[0];
      const end = shape.points[shape.points.length - 1];
      ctx.moveTo(start.x * scale + offsetX, start.y * scale + offsetY);
      ctx.lineTo(end.x * scale + offsetX, end.y * scale + offsetY);
      ctx.stroke();
    } else if (shape.type === 'rect' && shape.points.length >= 2) {
      const start = shape.points[0];
      const end = shape.points[shape.points.length - 1];
      ctx.strokeRect(
        start.x * scale + offsetX,
        start.y * scale + offsetY,
        (end.x - start.x) * scale,
        (end.y - start.y) * scale
      );
    } else if (shape.type === 'circle' && shape.points.length >= 2) {
      const start = shape.points[0];
      const end = shape.points[shape.points.length - 1];
      const radius = Math.sqrt(Math.pow((end.x - start.x) * scale, 2) + Math.pow((end.y - start.y) * scale, 2));
      ctx.arc(start.x * scale + offsetX, start.y * scale + offsetY, radius, 0, 2 * Math.PI);
      ctx.stroke();
    } else if (shape.type === 'text' && shape.text && shape.points.length >= 1) {
      const fontSize = Math.max(10, Math.round(shape.width * 5 * scale));
      ctx.font = `bold ${fontSize}px sans-serif`;
      ctx.fillStyle = shape.color || '#1f1f1f';
      ctx.fillText(shape.text, shape.points[0].x * scale + offsetX, shape.points[0].y * scale + offsetY);
    }
  });

  ctx.restore();
}

export function generateWhiteboardThumbnail(shapes: WhiteboardShape[]): string | undefined {
  if (typeof document === 'undefined' || !shapes || shapes.length === 0) return undefined;
  try {
    const canvas = document.createElement('canvas');
    renderWhiteboardShapesToCanvas(canvas, shapes, 480, 270, 16);
    const dataUrl = canvas.toDataURL('image/png');
    return dataUrl.length <= 160_000 ? dataUrl : undefined;
  } catch {
    return undefined;
  }
}

export function downloadWhiteboardShapesAsPng(shapes: WhiteboardShape[], fileName: string): void {
  if (typeof document === 'undefined') return;
  const canvas = document.createElement('canvas');
  renderWhiteboardShapesToCanvas(canvas, shapes, 1600, 960, 48);
  const link = document.createElement('a');
  link.download = `${fileName.replace(/[^a-zA-Z0-9_-]/g, '_') || 'whiteboard'}.png`;
  link.href = canvas.toDataURL('image/png');
  link.click();
}

export async function saveRoomWhiteboardWorkspace(
  roomId: string,
  shapes: WhiteboardShape[],
  meta: {
    meetingTitle?: string;
    hostId?: string;
    hostName?: string;
    policy?: WhiteboardSavePolicy;
  }
): Promise<void> {
  if (!roomId) return;
  const cleanShapes = sanitizeWhiteboardShapes(shapes);
  await setDoc(
    doc(db, 'rooms', roomId, 'workspace', 'whiteboard'),
    {
      roomId,
      meetingTitle: (meta.meetingTitle || `Meeting ${roomId}`).slice(0, 180),
      hostId: (meta.hostId || '').slice(0, 128),
      hostName: (meta.hostName || 'Host').slice(0, 120),
      policy: meta.policy || 'host_only',
      shapes: cleanShapes,
      shapeCount: cleanShapes.length,
      updatedAtMs: Date.now(),
    },
    { merge: true }
  );
}

export async function saveUserWhiteboardSnapshot(
  userId: string,
  roomId: string,
  meta: {
    meetingTitle?: string;
    hostId?: string;
    hostName?: string;
    policy?: WhiteboardSavePolicy;
    shapes: WhiteboardShape[];
  }
): Promise<void> {
  if (!userId || !roomId) return;
  const cleanShapes = sanitizeWhiteboardShapes(meta.shapes);
  const thumbnailDataUrl = generateWhiteboardThumbnail(cleanShapes);
  await setDoc(
    doc(db, 'users', userId, 'whiteboards', roomId),
    {
      roomId,
      meetingTitle: (meta.meetingTitle || `Meeting ${roomId}`).slice(0, 180),
      hostId: (meta.hostId || '').slice(0, 128),
      hostName: (meta.hostName || 'Host').slice(0, 120),
      policy: meta.policy || 'host_only',
      shapes: cleanShapes,
      shapeCount: cleanShapes.length,
      ...(thumbnailDataUrl ? { thumbnailDataUrl } : {}),
      updatedAtMs: Date.now(),
    },
    { merge: true }
  );
}

export async function saveRoomWhiteboardTab(
  roomId: string,
  tab: {
    id: string;
    title: string;
    order: number;
    shapes: WhiteboardShape[];
    createdAtMs?: number;
    createdBy?: string;
  }
): Promise<void> {
  if (!roomId || !tab.id) return;
  const cleanShapes = sanitizeWhiteboardShapes(tab.shapes);
  const now = Date.now();
  await setDoc(
    doc(db, 'rooms', roomId, 'workspaceBoards', tab.id),
    {
      id: tab.id.slice(0, 128),
      roomId: roomId.slice(0, 128),
      title: (tab.title || 'Board').trim().slice(0, 60) || 'Board',
      order: Number.isFinite(tab.order) ? Math.max(0, Math.round(tab.order)) : 0,
      shapes: cleanShapes,
      shapeCount: cleanShapes.length,
      createdAtMs: Number(tab.createdAtMs || now),
      updatedAtMs: now,
      createdBy: (tab.createdBy || '').slice(0, 128),
    },
    { merge: true }
  );
}

export async function deleteRoomWhiteboardTab(roomId: string, boardId: string): Promise<void> {
  if (!roomId || !boardId) return;
  await deleteDoc(doc(db, 'rooms', roomId, 'workspaceBoards', boardId));
}
