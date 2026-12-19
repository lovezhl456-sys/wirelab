// 仅声明画布实际调用的 Rete 2 经典预设接口，运行时由页面上的 UMD 脚本提供。
interface ReteNode {
  id: string;
  label: string;
  type: string;
  x: number;
  y: number;
  config?: Record<string, unknown>;
  child?: object;
  addInput(key: string, input: object): void;
  addOutput(key: string, output: object): void;
}

interface ReteConnection {
  id: string;
  source: string;
  sourceOutput: string;
  target: string;
  tone?: string;
  points?: { x: number; y: number }[];
}

interface Window {
  webkitAudioContext?: typeof AudioContext;
  Rete: {
    NodeEditor: new () => {
      addNode(node: ReteNode): Promise<boolean>;
      addConnection(link: ReteConnection): Promise<boolean>;
      getNodes(): ReteNode[];
      getConnections(): ReteConnection[];
    };
    ClassicPreset: {
      Socket: new (name: string) => object;
      Node: new (label: string) => ReteNode;
      Input: new (socket: object, label: string, multiple: boolean) => object;
      Output: new (socket: object, label: string, multiple: boolean) => object;
      Connection: new (source: ReteNode, output: string, target: ReteNode, input: string) => ReteConnection;
    };
  };
}
