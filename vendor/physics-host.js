// 本地画布向上游物理解算器提供材质、时钟和唤醒接口。
export const L = { physicsProfile: 'rope', physicsAmount: 1 };
export const live = { wires: 0 };
let requestFrame = () => {};
export function onWake(callback) { requestFrame = callback; }
export function wake() { requestFrame(); }
