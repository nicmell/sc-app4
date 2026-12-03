// A document of the editor, found by its URI: the language server keeps its text, and eval with
// this document runs in its environment.
Document {
    classvar <allDocuments, <>current;
    var <quuid, <title, <isEdited = false, envir;

    *initClass { allDocuments = IdentityDictionary.new }

    // The document of this URI, created if missing.
    *findByQUuid { |quuid|
        var key = quuid.asString.asSymbol;
        ^allDocuments[key] ?? {
            var document = LSPDocument.prNew(quuid.asString);
            allDocuments[key] = document;
            document
        }
    }

    // The file of a file:// URI, with its percent escapes still in place.
    path { ^if (quuid.beginsWith("file://")) { quuid.copyToEnd(7) } }

    envir { ^envir ?? { envir = Environment(32, nil, topEnvironment) } }

    envir_ { |environment| envir = environment }
}
