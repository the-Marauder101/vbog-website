import type { Box } from "./parse";
export function guessVendor(boxes: Box[], notThese?: string[]): string;
export function findGstin(boxes: Box[], own?: string): string;
export function findTotal(boxes: Box[]): number | null;
export function besideOf(boxes: Box[], where: number[][]): string;
export function isSideways(boxes: Box[]): boolean;
export function legibility(boxes: Box[]): number;
