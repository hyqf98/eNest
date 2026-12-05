// 接收裁剪空间顶点铺满画布，不参与片元材质计算。
attribute vec2 position;
void main() { gl_Position = vec4(position, 0., 1.); }
