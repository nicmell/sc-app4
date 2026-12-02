// Compiled only by the bridge tests, which add this folder with --include-path.
BrokenPrint {
    printOn { |stream| Error("broken printOn").throw }
}
