export function hasWebGL2(): boolean {
  try {
    if (new URLSearchParams(location.search).has("flat")) return false;
    return Boolean(document.createElement("canvas").getContext("webgl2"));
  } catch {
    return false;
  }
}
