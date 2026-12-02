// Counts the runs of StartUp, so that the bridge tests can check that the language server does
// not repeat them.
TauriTestStartUp {
    classvar <runs = 0;

    *initClass { StartUp.add { runs = runs + 1 } }
}
