// A document that the LanguageServer quark reads: the real text in UTF-8, kept in sync by the
// didOpen and didChange messages of the editor.
LSPDocument : Document {
    var <>languageId, <version, <text, <isOpen = false, view, projected, projectedMap;

    *prNew { |argQuuid| ^super.new.prInit(argQuuid) }

    // The entry of the LanguageServer quark: the view of the document, in UTF-16 units.
    *findByQUuid { |quuid| ^super.findByQUuid(quuid).view }

    prInit { |argQuuid| quuid = argQuuid }

    view { ^view ?? { view = LSPDocumentView(this) } }

    string { ^text }

    initFromLSP { |inLanguageId, inVersion, inText|
        languageId = inLanguageId;
        version = inVersion;
        text = inText;
        title = quuid.split($/).last;
        isEdited = false;
        projected = nil;
    }

    isOpen_ { |open| isOpen = open }

    documentWasSaved { isEdited = false }

    // LSP positions count UTF-16 units: the projection maps them to byte indices of text.
    applyChange { |newVersion, change|
        var map, start, end;
        version = newVersion;
        if (change.isWholeDocument) {
            text = change.text
        } {
            map = this.projectedMap;
            start = map[this.projected.lineCharToIndex(change.startLine, change.startChar).min(map.size - 1)];
            end = map[this.projected.lineCharToIndex(change.endLine, change.endChar).min(map.size - 1)];
            text = text.copyRange(0, start - 1) ++ change.text ++ text.copyRange(end, text.size - 1);
        };
        projected = nil;
        isEdited = true;
    }

    // text with one byte per UTF-16 unit: every non-ASCII character becomes a space, or two
    // spaces outside the BMP.
    projected {
        if (projected.isNil) { this.prProject };
        ^projected
    }

    // The byte index in text of every index in projected, and of its end.
    projectedMap {
        if (projected.isNil) { this.prProject };
        ^projectedMap
    }

    prProject {
        var chars = List.new, map = List.new, byte;
        (text ? "").do { |char, i|
            byte = char.ascii.bitAnd(255);
            case
            { byte < 128 } { chars.add(char); map.add(i) }
            { byte >= 240 } { chars.add($ ); chars.add($ ); map.add(i); map.add(i) }
            { byte >= 192 } { chars.add($ ); map.add(i) };
        };
        map.add((text ? "").size);
        projected = String.newFrom(chars);
        projectedMap = map.asArray;
    }
}

// What the LanguageServer quark sees of an LSPDocument: the same text and lines, with one byte
// per UTF-16 unit, so that its byte arithmetic on LSP positions holds.
LSPDocumentView {
    var <document;

    *new { |document| ^super.newCopyArgs(document) }

    initFromLSP { |languageId, version, text| document.initFromLSP(languageId, version, text) }
    isOpen_ { |open| document.isOpen_(open) }
    isOpen { ^document.isOpen }
    documentWasSaved { document.documentWasSaved }
    applyChange { |version, change| document.applyChange(version, change) }
    string { ^document.projected }
    text { ^document.projected }
    // The quark keys a cache by path, so a document without a file gives its URI.
    path { ^document.path ? document.quuid }
    version { ^document.version }
    envir { ^document.envir }
    title { ^document.title }
    quuid { ^document.quuid }

    charRangeForLine { |line|
        var startChar = 0, currentLine = 0, endChar, string = this.string, stringSize = string.size;
        while { (currentLine < line) and: { startChar < stringSize } } {
            if (string[startChar] == Char.nl) { currentLine = currentLine + 1 };
            startChar = startChar + 1;
        };
        endChar = startChar;
        while { (string[endChar + 1] != Char.nl) and: { endChar < stringSize } } {
            endChar = endChar + 1
        };
        ^[startChar, endChar]
    }

    getLine { |line|
        var start, end;
        #start, end = this.charRangeForLine(line);
        ^this.string[start..end]
    }
}

// One change of a didChange message, in LSP positions, or the whole text.
LSPDocumentChange {
    var <>startLine, <>startChar, <>endLine, <>endChar, <>text;

    *new { |startLine, startChar, endLine, endChar, text|
        ^super.newCopyArgs(startLine, startChar, endLine, endChar, text)
    }

    *wholeDocument { |text| ^this.new(nil, nil, nil, nil, text) }

    isWholeDocument { ^[startLine, startChar, endLine, endChar].includes(nil) }
}
