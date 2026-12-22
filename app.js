
console.log("THE ONE PIECE IS REAL!!!-Whitebeard (Loaded)");
console.log("Genesis2SB3 v1.5 — 68000 MOVE instruction expansion");

/*
 * Genesis2SB3 v1.5
 *
 * Existing supported subset:
 *   NOP, MOVEQ, BRA/BNE short, TST startup reads, LEA d16(PC),
 *   MOVEM.W/L (A5)+ for the two tested Sonic startup opcodes.
 *
 * New MOVE subset:
 *   MOVE.B/W/L <supported source EA>,Dn
 *   MOVEA.W/L <supported source EA>,An
 *
 * Supported source EAs:
 *   Dn, An (word/long only), (An), (An)+, -(An), d16(An),
 *   absolute.W, absolute.L, d16(PC), immediate.
 *
 * MOVE destinations are currently Dn or An (MOVEA). General writes to
 * memory are not implemented. Known startup hardware reads at $00A10001,
 * $00A10008, $00A1000C and $00C00004 are simplified as zero. This is not
 * a complete Genesis emulator: graphics, sound, writable RAM, interrupts,
 * and controller input are not implemented.
 *
 * JSZip must load before this file.
 */

var romInput = document.getElementById("romInput");
var dropZone = document.getElementById("dropZone");
var romInfo = document.getElementById("romInfo");
var romName = document.getElementById("romName");
var romSize = document.getElementById("romSize");
var romStatus = document.getElementById("romStatus");
var removeRom = document.getElementById("removeRom");
var compileButton = document.getElementById("compileButton");
var progressContainer = document.getElementById("progressContainer");
var progressBar = document.getElementById("progressBar");
var progressText = document.getElementById("progressText");
var progressPercent = document.getElementById("progressPercent");
var status = document.getElementById("status");
var result = document.getElementById("result");
var resultText = document.getElementById("resultText");
var downloadButton = document.getElementById("downloadButton");

var currentROM = null;
var currentAnalysis = null;
var currentDownloadURL = null;
var ROM_EMBED_LIMIT = 65536;
var CPU_STEP_LIMIT = 100;

function show(el) { if (el) el.classList.remove("hidden"); }
function hide(el) { if (el) el.classList.add("hidden"); }

function formatBytes(n) {
    if (n < 1024) return n + " B";
    if (n < 1048576) return (n / 1024).toFixed(2) + " KB";
    return (n / 1048576).toFixed(2) + " MB";
}

function setStatus(message) { if (status) status.textContent = message; }

function setProgress(percent, message) {
    if (progressBar) progressBar.style.width = percent + "%";
    if (progressPercent) progressPercent.textContent = Math.round(percent) + "%";
    if (progressText) progressText.textContent = message;
}

function escapeXML(value) {
    return String(value)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&apos;");
}

function shorten(value, maxLength) {
    value = String(value || "");
    return value.length > maxLength ? value.slice(0, maxLength - 3) + "..." : value;
}

function hex(value, digits) {
    if (value == null || !Number.isFinite(value)) return "Unavailable";
    return "0x" + value.toString(16).toUpperCase().padStart(digits || 4, "0");
}

function readU16(view, offset) {
    return offset + 2 <= view.byteLength ? view.getUint16(offset, false) : null;
}

function readU32(view, offset) {
    return offset + 4 <= view.byteLength ? view.getUint32(offset, false) : null;
}

function decodeASCII(bytes, start, length) {
    var output = "";
    for (var i = start; i < Math.min(start + length, bytes.length); i++) {
        var byte = bytes[i];
        output += byte === 0 ? " " : (byte >= 32 && byte <= 126 ? String.fromCharCode(byte) : " ");
    }
    return output.replace(/\s+/g, " ").trim();
}

/* =========================================================
   GENESIS ROM ANALYZER
   ========================================================= */

function analyzeGenesisROM(bytes) {
    var view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    var analysis = {
        filename: currentROM ? currentROM.name : "Unknown ROM",
        fileSize: bytes.length,
        fileSizeFormatted: formatBytes(bytes.length),
        headerPresent: bytes.length >= 0x200,
        initialStackPointer: readU32(view, 0),
        resetVector: readU32(view, 4),
        consoleName: decodeASCII(bytes, 0x100, 16),
        copyright: decodeASCII(bytes, 0x110, 16),
        domesticTitle: decodeASCII(bytes, 0x120, 48),
        internationalTitle: decodeASCII(bytes, 0x150, 48),
        serialNumber: decodeASCII(bytes, 0x180, 14),
        storedChecksum: readU16(view, 0x18E),
        romStart: readU32(view, 0x1A0),
        romEnd: readU32(view, 0x1A4),
        ramStart: readU32(view, 0x1A8),
        ramEnd: readU32(view, 0x1AC)
    };

    analysis.consoleLooksLikeGenesis = /SEGA/i.test(analysis.consoleName);
    analysis.calculatedChecksum = null;
    analysis.checksumMatches = null;

    if (bytes.length >= 0x200) {
        var sum = 0;
        for (var p = 0x200; p < bytes.length; p += 2) {
            sum = (sum + (bytes[p] << 8) + (p + 1 < bytes.length ? bytes[p + 1] : 0)) & 0xFFFF;
        }
        analysis.calculatedChecksum = sum;
        analysis.checksumMatches = sum === analysis.storedChecksum;
    }

    analysis.declaredROMBytes =
        analysis.romStart !== null && analysis.romEnd !== null && analysis.romEnd >= analysis.romStart
            ? analysis.romEnd - analysis.romStart + 1
            : null;
    analysis.declaredSizeMatches = analysis.declaredROMBytes === null
        ? null
        : analysis.declaredROMBytes === bytes.length;
    analysis.title = analysis.internationalTitle || analysis.domesticTitle || analysis.filename;
    analysis.findings = [];

    if (!analysis.headerPresent) analysis.findings.push("ROM is shorter than the standard header.");
    if (analysis.headerPresent && !analysis.consoleLooksLikeGenesis) {
        analysis.findings.push("Console identifier does not clearly match a Genesis header.");
    }
    if (analysis.checksumMatches === true) {
        analysis.findings.push("Calculated checksum matches stored checksum.");
    } else if (analysis.checksumMatches === false) {
        analysis.findings.push("Checksum differs; the ROM may be modified or unusual.");
    }
    if (analysis.declaredSizeMatches === false) {
        analysis.findings.push("Declared ROM size differs from uploaded file size.");
    }
    if (analysis.resetVector !== null && analysis.resetVector >= bytes.length) {
        analysis.findings.push("Reset vector is outside the uploaded ROM byte range.");
    }
    if (!analysis.findings.length) {
        analysis.findings.push("No obvious header issues detected; compatibility is not guaranteed.");
    }
    return analysis;
}

function printAnalysis(a) {
    console.group("Genesis2SB3 v1.5 — ROM Analysis");
    ["filename", "fileSizeFormatted", "title", "consoleName", "copyright", "domesticTitle", "internationalTitle", "serialNumber"].forEach(function (key) {
        console.log(key + ":", a[key]);
    });
    console.log("Initial stack pointer:", hex(a.initialStackPointer, 8));
    console.log("Reset vector:", hex(a.resetVector, 8));
    console.log("Stored checksum:", hex(a.storedChecksum, 4), "Calculated:", hex(a.calculatedChecksum, 4), "Match:", a.checksumMatches);
    console.log("Findings:", a.findings);
    console.groupEnd();
}

/* =========================================================
   FILE LOADING AND UI
   ========================================================= */

function loadROM(file) {
    if (!file) return;
    currentROM = file;
    currentAnalysis = null;
    if (romName) romName.textContent = file.name;
    if (romSize) romSize.textContent = formatBytes(file.size);
    if (romStatus) romStatus.textContent = "ROM loaded. Ready for v1.5 analysis.";
    show(romInfo);
    show(compileButton);
    if (compileButton) {
        compileButton.disabled = false;
        compileButton.removeAttribute("disabled");
        compileButton.classList.remove("disabled", "hidden");
        compileButton.setAttribute("aria-disabled", "false");
    }
    hide(result);
    hide(progressContainer);
    setStatus("ROM loaded. Genesis2SB3 v1.5 is ready.");
    console.log("ROM ready:", file.name, formatBytes(file.size));
}

if (romInput) {
    romInput.addEventListener("change", function () {
        if (this.files && this.files[0]) loadROM(this.files[0]);
    });
}

if (dropZone) {
    dropZone.addEventListener("dragover", function (event) {
        event.preventDefault();
        dropZone.classList.add("dragging");
    });
    dropZone.addEventListener("dragleave", function () {
        dropZone.classList.remove("dragging");
    });
    dropZone.addEventListener("drop", function (event) {
        event.preventDefault();
        dropZone.classList.remove("dragging");
        if (event.dataTransfer && event.dataTransfer.files && event.dataTransfer.files[0]) {
            loadROM(event.dataTransfer.files[0]);
        }
    });
    dropZone.addEventListener("click", function () {
        if (romInput) romInput.click();
    });
}

if (removeRom) {
    removeRom.addEventListener("click", function () {
        currentROM = null;
        currentAnalysis = null;
        if (romInput) romInput.value = "";
        hide(romInfo);
        hide(compileButton);
        hide(result);
        hide(progressContainer);
        if (compileButton) {
            compileButton.disabled = true;
            compileButton.setAttribute("disabled", "disabled");
            compileButton.setAttribute("aria-disabled", "true");
        }
        if (currentDownloadURL) {
            URL.revokeObjectURL(currentDownloadURL);
            currentDownloadURL = null;
        }
        setStatus("No ROM loaded.");
    });
}

/* =========================================================
   SCRATCH PROJECT GENERATOR
   ========================================================= */

function buildScratchProject(analysis, romBytes) {
    var blocks = {};
    var blockCounter = 0;

    var variableNames = [
        "PC", "Opcode", "Immediate", "Register", "Register Mask", "Transfer Count",
        "Steps", "Halted", "Result", "Instruction PC", "Fault PC", "Fault Opcode", "Supported",
        "Zero Flag", "Negative Flag", "Overflow Flag", "Carry Flag",
        "Memory Address", "Memory Value",
        "EA Mode", "EA Register", "Destination Mode", "Destination Register",
        "Operand Size", "Instruction Length", "Source Value", "Source Valid",
        "Source Is Memory", "Source PostIncrement",
        "D0", "D1", "D2", "D3", "D4", "D5", "D6", "D7",
        "A0", "A1", "A2", "A3", "A4", "A5", "A6", "A7"
    ];

    var variableIds = {};
    variableNames.forEach(function (name) {
        variableIds[name] = "g2s15_var_" + name;
    });

    var romListId = "g2s15_rom_data";
    var registers = ["D0", "D1", "D2", "D3", "D4", "D5", "D6", "D7"];
    var addressRegisters = ["A0", "A1", "A2", "A3", "A4", "A5", "A6", "A7"];
    var embeddedROM = Array.prototype.slice.call(romBytes, 0, ROM_EMBED_LIMIT).map(String);

    function newId() {
        blockCounter++;
        return "g2s15_block_" + blockCounter;
    }

    function addBlock(opcode, inputs, fields, topLevel) {
        var blockId = newId();
        blocks[blockId] = {
            opcode: opcode,
            next: null,
            parent: null,
            inputs: inputs || {},
            fields: fields || {},
            shadow: false,
            topLevel: !!topLevel
        };
        if (topLevel) {
            blocks[blockId].x = 30;
            blocks[blockId].y = 30;
        }
        Object.keys(blocks[blockId].inputs).forEach(function (key) {
            var input = blocks[blockId].inputs[key];
            if (input && typeof input[1] === "string" && blocks[input[1]]) {
                blocks[input[1]].parent = blockId;
            }
        });
        return blockId;
    }

    function numberLiteral(value) { return [1, [4, String(value)]]; }
    function textLiteral(value) { return [1, [10, String(value)]]; }

    function setInput(parentId, name, value, kind) {
        if (typeof value === "number") {
            blocks[parentId].inputs[name] = numberLiteral(value);
            return;
        }
        if (value && value.literalText !== undefined) {
            blocks[parentId].inputs[name] = textLiteral(value.literalText);
            return;
        }
        if (kind === "bool") {
            blocks[parentId].inputs[name] = [2, value];
        } else {
            blocks[parentId].inputs[name] = [3, value, kind === "text" ? [10, ""] : [4, "0"]];
        }
        if (typeof value === "string" && blocks[value]) blocks[value].parent = parentId;
    }

    function setLiteral(parentId, name, value, kind) {
        blocks[parentId].inputs[name] = kind === "text" ? textLiteral(value) : numberLiteral(value);
    }

    function chain(ids, firstParent) {
        // Command sequences are occasionally assembled from nested arrays;
        // flatten them so next connections always contain a single block ID.
        ids = ids.flat(Infinity);
        for (var i = 0; i < ids.length; i++) {
            blocks[ids[i]].parent = i === 0 ? (firstParent || null) : ids[i - 1];
            blocks[ids[i]].next = i + 1 < ids.length ? ids[i + 1] : null;
        }
        return ids.length ? ids[0] : null;
    }

    function variableReporter(name) {
        return addBlock("data_variable", {}, { VARIABLE: [name, variableIds[name]] });
    }

    function listItemReporter(indexReporter) {
        var id = addBlock("data_itemoflist", {}, {
            LIST: ["ROM Data (first 64 KiB)", romListId]
        });
        setInput(id, "INDEX", indexReporter);
        return id;
    }

    function math(opcode, left, right) {
        var id = addBlock(opcode);
        setInput(id, "NUM1", left);
        setInput(id, "NUM2", right);
        return id;
    }

    function compare(opcode, left, right) {
        var id = addBlock(opcode);
        setInput(id, "OPERAND1", left);
        setInput(id, "OPERAND2", right);
        return id;
    }

    function equals(left, right) { return compare("operator_equals", left, right); }
    function greater(left, right) { return compare("operator_gt", left, right); }
    function less(left, right) { return compare("operator_lt", left, right); }

    function greaterEqual(left, right) {
        var id = addBlock("operator_not");
        setInput(id, "OPERAND", less(left, right), "bool");
        return id;
    }

    function lessEqual(left, right) {
        var id = addBlock("operator_not");
        setInput(id, "OPERAND", greater(left, right), "bool");
        return id;
    }

    function andCondition(left, right) {
        var id = addBlock("operator_and");
        setInput(id, "OPERAND1", left, "bool");
        setInput(id, "OPERAND2", right, "bool");
        return id;
    }

    function setVariable(name, value) {
        var id = addBlock("data_setvariableto", {}, { VARIABLE: [name, variableIds[name]] });
        if (typeof value === "number") setLiteral(id, "VALUE", value);
        else if (value && value.literalText !== undefined) setLiteral(id, "VALUE", value.literalText, "text");
        else setInput(id, "VALUE", value);
        return id;
    }

    function changeVariable(name, value) {
        var id = addBlock("data_changevariableby", {}, { VARIABLE: [name, variableIds[name]] });
        setInput(id, "VALUE", value);
        return id;
    }

    function ifElse(condition, yesIds, noIds) {
        var id = addBlock("control_if_else");
        setInput(id, "CONDITION", condition, "bool");
        var yes = chain(yesIds || [], id);
        var no = chain(noIds || [], id);
        blocks[id].inputs.SUBSTACK = [2, yes];
        blocks[id].inputs.SUBSTACK2 = [2, no];
        return id;
    }

    function ifOnly(condition, bodyIds) {
        var id = addBlock("control_if");
        setInput(id, "CONDITION", condition, "bool");
        var first = chain(bodyIds || [], id);
        blocks[id].inputs.SUBSTACK = [2, first];
        return id;
    }

    function floorReporter(value) {
        var id = addBlock("operator_mathop");
        setInput(id, "NUM", value);
        blocks[id].fields.OPERATOR = ["floor", null];
        return id;
    }

    function mod(left, right) { return math("operator_mod", left, right); }
    function add(left, right) { return math("operator_add", left, right); }
    function subtract(left, right) { return math("operator_subtract", left, right); }
    function multiply(left, right) { return math("operator_multiply", left, right); }
    function divide(left, right) { return math("operator_divide", left, right); }

    function setPCPlusTwo() {
        return setVariable("PC", add(variableReporter("PC"), 2));
    }

    function setPCPlusFour() {
        return setVariable("PC", add(variableReporter("PC"), 4));
    }

    function setPCPlusSix() {
        return setVariable("PC", add(variableReporter("PC"), 6));
    }

    function romByteAtInstructionOffset(offset) {
        return listItemReporter(add(variableReporter("Instruction PC"), offset + 1));
    }

    function readWordExtensionAtInstructionPC() {
        return add(multiply(romByteAtInstructionOffset(2), 256), romByteAtInstructionOffset(3));
    }

    function readLongExtensionAtInstructionPC() {
        var b0 = romByteAtInstructionOffset(2);
        var b1 = romByteAtInstructionOffset(3);
        var b2 = romByteAtInstructionOffset(4);
        var b3 = romByteAtInstructionOffset(5);
        var hi = add(multiply(b0, 256), b1);
        var lo = add(multiply(b2, 256), b3);
        return add(multiply(hi, 65536), lo);
    }

    function romByteAtMemoryAddress(offset) {
        return listItemReporter(add(variableReporter("Memory Address"), offset + 1));
    }

    function readWordAtMemoryAddress() {
        return add(multiply(romByteAtMemoryAddress(0), 256), romByteAtMemoryAddress(1));
    }

    function readLongAtMemoryAddress() {
        var b0 = romByteAtMemoryAddress(0);
        var b1 = romByteAtMemoryAddress(1);
        var b2 = romByteAtMemoryAddress(2);
        var b3 = romByteAtMemoryAddress(3);
        return add(multiply(add(multiply(b0, 256), b1), 65536), add(multiply(b2, 256), b3));
    }

    function makeHighOpcodeByte() {
        return floorReporter(divide(variableReporter("Opcode"), 256));
    }

    function makeTopOpcodeNibble() {
        return floorReporter(divide(variableReporter("Opcode"), 4096));
    }

    /* Select one of the eight address registers into a scratch variable. */
    function selectAddressRegister(targetVariable, selectorVariable) {
        var fallback = [];
        for (var n = 7; n >= 0; n--) {
            fallback = [ifElse(
                equals(variableReporter(selectorVariable), n),
                [setVariable(targetVariable, variableReporter("A" + n))],
                fallback
            )];
        }
        return fallback;
    }

    /* Select one of the eight data registers into a scratch variable. */
    function selectDataRegister(targetVariable, selectorVariable) {
        var fallback = [];
        for (var n = 7; n >= 0; n--) {
            fallback = [ifElse(
                equals(variableReporter(selectorVariable), n),
                [setVariable(targetVariable, variableReporter("D" + n))],
                fallback
            )];
        }
        return fallback;
    }

    /* Update one selected address register by Operand Size. A7 byte steps are 2. */
    function changeSelectedAddressRegister(selectorVariable, direction) {
        var fallback = [];
        for (var n = 7; n >= 0; n--) {
            var normalAmount = variableReporter("Operand Size");
            var normalUpdate = setVariable(
                "A" + n,
                direction > 0
                    ? add(variableReporter("A" + n), normalAmount)
                    : subtract(variableReporter("A" + n), normalAmount)
            );
            var updateBody;
            if (n === 7) {
                var byteUpdate = setVariable(
                    "A7",
                    direction > 0
                        ? add(variableReporter("A7"), 2)
                        : subtract(variableReporter("A7"), 2)
                );
                updateBody = [ifElse(
                    equals(variableReporter("Operand Size"), 1),
                    [byteUpdate],
                    [normalUpdate]
                )];
            } else {
                updateBody = [normalUpdate];
            }
            fallback = [ifElse(
                equals(variableReporter(selectorVariable), n),
                updateBody,
                fallback
            )];
        }
        return fallback;
    }

    function setMemoryAddressFromAddressRegister(selectorVariable, displacement) {
        var fallback = [];
        for (var n = 7; n >= 0; n--) {
            var addressExpression = displacement
                ? add(variableReporter("A" + n), variableReporter("Immediate"))
                : variableReporter("A" + n);
            fallback = [ifElse(
                equals(variableReporter(selectorVariable), n),
                [setVariable("Memory Address", addressExpression)],
                fallback
            )];
        }
        return fallback;
    }

    /* =====================================================
       COMMON INSTRUCTION HANDLERS
       ===================================================== */

    /* Instruction fetch: PC is a zero-based ROM byte offset; Scratch lists are one-based. */
    var fetchHighByte = listItemReporter(add(variableReporter("PC"), 1));
    var fetchLowByte = listItemReporter(add(variableReporter("PC"), 2));
    var fetchOpcodeValue = add(multiply(fetchHighByte, 256), fetchLowByte);
    var fetchOpcode = setVariable("Opcode", fetchOpcodeValue);

    var nopBody = [setVariable("Supported", 1), setPCPlusTwo()];

    // MOVEQ #signed-byte,Dn
    var opcodeMinusBase = subtract(variableReporter("Opcode"), 0x7000);
    var moveqRegister = floorReporter(divide(opcodeMinusBase, 512));
    var moveqImmediate = mod(variableReporter("Opcode"), 256);
    var moveqSignExtend = ifOnly(
        greater(variableReporter("Immediate"), 127),
        [setVariable("Immediate", subtract(variableReporter("Immediate"), 256))]
    );
    var moveqRegisterDispatch = [];
    for (var r = 7; r >= 0; r--) {
        moveqRegisterDispatch = [ifElse(
            equals(variableReporter("Register"), r),
            [setVariable("D" + r, variableReporter("Immediate"))],
            moveqRegisterDispatch
        )];
    }
    var moveqBody = [
        setVariable("Supported", 1),
        setVariable("Register", moveqRegister),
        setVariable("Immediate", moveqImmediate),
        moveqSignExtend
    ].concat(moveqRegisterDispatch);
    moveqBody.push(setPCPlusTwo());

    // BRA short displacement.
    var branchSignExtend = ifOnly(
        greater(variableReporter("Immediate"), 127),
        [setVariable("Immediate", subtract(variableReporter("Immediate"), 256))]
    );
    var branchBody = [
        setVariable("Supported", 1),
        setVariable("Immediate", mod(variableReporter("Opcode"), 256)),
        branchSignExtend,
        setVariable("PC", add(add(variableReporter("PC"), 2), variableReporter("Immediate")))
    ];

    // BNE short displacement.
    var bneSignExtend = ifOnly(
        greater(variableReporter("Immediate"), 127),
        [setVariable("Immediate", subtract(variableReporter("Immediate"), 256))]
    );
    var bneBody = [
        setVariable("Supported", 1),
        setVariable("Immediate", mod(variableReporter("Opcode"), 256)),
        bneSignExtend,
        ifElse(
            equals(variableReporter("Zero Flag"), 0),
            [setVariable("PC", add(add(variableReporter("PC"), 2), variableReporter("Immediate")))],
            [setPCPlusTwo()]
        )
    ];

    // TST.W / TST.L absolute-long for the two observed startup ports.
    var tstAddressExpression = readLongExtensionAtInstructionPC();
    var tstSetAddress = setVariable("Memory Address", tstAddressExpression);
    var tstLongTarget = andCondition(
        equals(variableReporter("Memory Address"), 0x00A10008),
        equals(variableReporter("Opcode"), 0x4AB9)
    );
    var tstWordTarget = andCondition(
        equals(variableReporter("Memory Address"), 0x00A1000C),
        equals(variableReporter("Opcode"), 0x4A79)
    );
    function makeTstSuccess() {
        return [
            setVariable("Memory Value", 0),
            setVariable("Zero Flag", 1),
            setVariable("Negative Flag", 0),
            setVariable("Overflow Flag", 0),
            setVariable("Carry Flag", 0),
            setVariable("Supported", 1),
            setPCPlusSix()
        ];
    }
    var tstFailure = [
        setVariable("Fault PC", variableReporter("Instruction PC")),
        setVariable("Fault Opcode", variableReporter("Opcode")),
        setVariable("Result", { literalText: "STOPPED: TST read used an I/O address not modeled by this prototype." }),
        setVariable("Halted", 1)
    ];
    var tstBody = [
        tstSetAddress,
        ifElse(tstLongTarget, makeTstSuccess(), [ifElse(tstWordTarget, makeTstSuccess(), tstFailure)])
    ];

    // LEA d16(PC),An.
    var leaRaw = readWordExtensionAtInstructionPC();
    var leaBody = [
        setVariable("Supported", 1),
        setVariable("Immediate", leaRaw),
        ifOnly(
            greater(variableReporter("Immediate"), 32767),
            [setVariable("Immediate", subtract(variableReporter("Immediate"), 65536))]
        ),
        setVariable("Register", floorReporter(divide(subtract(makeHighOpcodeByte(), 0x41), 2))),
        setVariable("Memory Address", add(add(variableReporter("Instruction PC"), 2), variableReporter("Immediate")))
    ];
    var leaRegDispatch = [];
    for (var ar = 7; ar >= 0; ar--) {
        leaRegDispatch = [ifElse(
            equals(variableReporter("Register"), ar),
            [setVariable("A" + ar, variableReporter("Memory Address"))],
            leaRegDispatch
        )];
    }
    leaBody.push(leaRegDispatch[0]);
    leaBody.push(setPCPlusFour());

    // MOVEM.W/L (A5)+ for the two Sonic startup opcodes.
    function makeMovemBody(transferSize) {
        var body = [
            setVariable("Supported", 1),
            setVariable("Register Mask", readWordExtensionAtInstructionPC()),
            setVariable("Memory Address", variableReporter("A5")),
            setVariable("Transfer Count", 0)
        ];
        for (var bit = 0; bit < 16; bit++) {
            var bitValue = mod(
                floorReporter(divide(variableReporter("Register Mask"), Math.pow(2, bit))),
                2
            );
            var destination = bit < 8 ? "D" + bit : "A" + (bit - 8);
            var readValue = transferSize === 2 ? readWordAtMemoryAddress() : readLongAtMemoryAddress();
            var load = [setVariable("Memory Value", readValue)];
            if (transferSize === 2) {
                load.push(ifOnly(
                    greater(variableReporter("Memory Value"), 32767),
                    [setVariable("Memory Value", subtract(variableReporter("Memory Value"), 65536))]
                ));
            }
            load.push(setVariable(destination, variableReporter("Memory Value")));
            load.push(changeVariable("Memory Address", transferSize));
            load.push(changeVariable("Transfer Count", 1));
            body.push(ifOnly(equals(bitValue, 1), load));
        }
        body.push(setVariable("A5", variableReporter("Memory Address")));
        body.push(setPCPlusFour());
        return body;
    }
    var movemWordBody = makeMovemBody(2);
    var movemLongBody = makeMovemBody(4);

    /* =====================================================
       MOVE / MOVEA SOURCE EFFECTIVE-ADDRESS HANDLERS
       ===================================================== */

    function setSourceMemoryFlags(postIncrement) {
        return [
            setVariable("Source Is Memory", 1),
            setVariable("Source PostIncrement", postIncrement ? 1 : 0),
            setVariable("Source Valid", 1)
        ];
    }

    function makeAddressIndirectBody(mode) {
        var commands;
        if (mode === 4) {
            commands = [setVariable("Source Is Memory", 1), setVariable("Source PostIncrement", 0), setVariable("Source Valid", 1)];
            commands = commands.concat(changeSelectedAddressRegister("EA Register", -1));
            commands = commands.concat(setMemoryAddressFromAddressRegister("EA Register", false));
        } else {
            commands = setSourceMemoryFlags(mode === 3);
            commands = commands.concat(setMemoryAddressFromAddressRegister("EA Register", false));
        }
        return commands;
    }

    function makeDisplacementAddressBody() {
        return [
            setVariable("Instruction Length", 4),
            setVariable("Immediate", readWordExtensionAtInstructionPC()),
            ifOnly(
                greater(variableReporter("Immediate"), 32767),
                [setVariable("Immediate", subtract(variableReporter("Immediate"), 65536))]
            ),
            setVariable("Source Is Memory", 1),
            setVariable("Source PostIncrement", 0),
            setVariable("Source Valid", 1)
        ].concat(setMemoryAddressFromAddressRegister("EA Register", true));
    }

    function makeAbsoluteWordBody() {
        return [
            setVariable("Instruction Length", 4),
            setVariable("Immediate", readWordExtensionAtInstructionPC()),
            ifOnly(
                greater(variableReporter("Immediate"), 32767),
                [setVariable("Immediate", subtract(variableReporter("Immediate"), 65536))]
            ),
            setVariable("Memory Address", variableReporter("Immediate")),
            setVariable("Source Is Memory", 1),
            setVariable("Source PostIncrement", 0),
            setVariable("Source Valid", 1)
        ];
    }

    function makeAbsoluteLongBody() {
        return [
            setVariable("Instruction Length", 6),
            setVariable("Memory Address", readLongExtensionAtInstructionPC()),
            setVariable("Source Is Memory", 1),
            setVariable("Source PostIncrement", 0),
            setVariable("Source Valid", 1)
        ];
    }

    function makePCDisplacementBody() {
        return [
            setVariable("Instruction Length", 4),
            setVariable("Immediate", readWordExtensionAtInstructionPC()),
            ifOnly(
                greater(variableReporter("Immediate"), 32767),
                [setVariable("Immediate", subtract(variableReporter("Immediate"), 65536))]
            ),
            setVariable("Memory Address", add(add(variableReporter("Instruction PC"), 2), variableReporter("Immediate"))),
            setVariable("Source Is Memory", 1),
            setVariable("Source PostIncrement", 0),
            setVariable("Source Valid", 1)
        ];
    }

    function makeImmediateSourceBody(size) {
        var commands = [setVariable("Instruction Length", size === 4 ? 6 : 4)];
        if (size === 4) {
            commands.push(setVariable("Source Value", readLongExtensionAtInstructionPC()));
        } else {
            commands.push(setVariable("Immediate", readWordExtensionAtInstructionPC()));
            commands.push(setVariable("Source Value", size === 1 ? mod(variableReporter("Immediate"), 256) : variableReporter("Immediate")));
        }
        commands.push(setVariable("Source Is Memory", 0));
        commands.push(setVariable("Source PostIncrement", 0));
        commands.push(setVariable("Source Valid", 1));
        return commands;
    }

    function makeDataRegisterSourceBody() {
        var body = [setVariable("Source Is Memory", 0), setVariable("Source PostIncrement", 0), setVariable("Source Valid", 1)];
        body = body.concat(selectDataRegister("Source Value", "EA Register"));
        return body;
    }

    function makeAddressRegisterSourceBody(size) {
        var validBody = [setVariable("Source Is Memory", 0), setVariable("Source PostIncrement", 0), setVariable("Source Valid", 1)];
        validBody = validBody.concat(selectAddressRegister("Source Value", "EA Register"));
        return [ifElse(
            equals(variableReporter("Operand Size"), 1),
            [setVariable("Source Valid", 0)],
            validBody
        )];
    }

    function makeModeSevenSourceDispatch(size) {
        var immediateBody = makeImmediateSourceBody(size);
        var reg4Dispatch = ifElse(equals(variableReporter("EA Register"), 4), immediateBody, [setVariable("Source Valid", 0)]);
        var reg2Dispatch = ifElse(equals(variableReporter("EA Register"), 2), makePCDisplacementBody(), [reg4Dispatch]);
        var reg1Dispatch = ifElse(equals(variableReporter("EA Register"), 1), makeAbsoluteLongBody(), [reg2Dispatch]);
        return ifElse(equals(variableReporter("EA Register"), 0), makeAbsoluteWordBody(), [reg1Dispatch]);
    }

    function makeSourceEADispatch(size) {
        function invalidSourceBranch() {
            return [setVariable("Source Valid", 0)];
        }
        var modeSeven = makeModeSevenSourceDispatch(size);
        var modeFive = makeDisplacementAddressBody();
        var modeFour = makeAddressIndirectBody(4);
        var modeThree = makeAddressIndirectBody(3);
        var modeTwo = makeAddressIndirectBody(2);
        var modeOne = makeAddressRegisterSourceBody(size);
        var modeZero = makeDataRegisterSourceBody();

        var dispatch = invalidSourceBranch();
        dispatch = [ifElse(equals(variableReporter("EA Mode"), 7), [modeSeven], dispatch)];
        dispatch = [ifElse(equals(variableReporter("EA Mode"), 6), invalidSourceBranch(), dispatch)];
        dispatch = [ifElse(equals(variableReporter("EA Mode"), 5), modeFive, dispatch)];
        dispatch = [ifElse(equals(variableReporter("EA Mode"), 4), modeFour, dispatch)];
        dispatch = [ifElse(equals(variableReporter("EA Mode"), 3), modeThree, dispatch)];
        dispatch = [ifElse(equals(variableReporter("EA Mode"), 2), modeTwo, dispatch)];
        dispatch = [ifElse(equals(variableReporter("EA Mode"), 1), modeOne, dispatch)];
        dispatch = [ifElse(equals(variableReporter("EA Mode"), 0), modeZero, dispatch)];
        return dispatch;
    }

    function makeMemoryReadValue(size) {
        if (size === 1) return setVariable("Source Value", romByteAtMemoryAddress(0));
        if (size === 2) return setVariable("Source Value", readWordAtMemoryAddress());
        return setVariable("Source Value", readLongAtMemoryAddress());
    }

    function makeKnownHardwareAddressCheck() {
        var isPort01 = equals(variableReporter("Memory Address"), 0x00A10001);
        var isPort08 = equals(variableReporter("Memory Address"), 0x00A10008);
        var isPort0C = equals(variableReporter("Memory Address"), 0x00A1000C);
        var isVDPStatus = equals(variableReporter("Memory Address"), 0x00C00004);
        return ifElse(isPort01, [setVariable("Source Value", 0)], [ifElse(
            isPort08,
            [setVariable("Source Value", 0)],
            [ifElse(isPort0C, [setVariable("Source Value", 0)], [ifElse(isVDPStatus, [setVariable("Source Value", 0)], [setVariable("Source Valid", 0)])])]
        )]);
    }

    function makeMemoryReadBody(size) {
        var inROM = andCondition(
            greaterEqual(variableReporter("Memory Address"), 0),
            lessEqual(add(variableReporter("Memory Address"), size), embeddedROM.length)
        );
        return [ifElse(
            inROM,
            [makeMemoryReadValue(size), setVariable("Source Valid", 1)],
            [makeKnownHardwareAddressCheck()]
        )];
    }

    function makePostIncrementBody() {
        return [ifOnly(
            andCondition(
                equals(variableReporter("Source Valid"), 1),
                equals(variableReporter("Source PostIncrement"), 1)
            ),
            changeSelectedAddressRegister("EA Register", 1)
        )];
    }

    function makeNormalizeSourceBody(size) {
        if (size === 1) {
            return [setVariable("Source Value", mod(variableReporter("Source Value"), 256))];
        }
        if (size === 2) {
            return [setVariable("Source Value", mod(variableReporter("Source Value"), 65536))];
        }
        return [ifOnly(
            less(variableReporter("Source Value"), 0),
            [setVariable("Source Value", add(variableReporter("Source Value"), 4294967296))]
        )];
    }

    function makeDataRegisterWriteBody(size) {
        var fallback = [];
        for (var n = 7; n >= 0; n--) {
            var resultExpression;
            if (size === 1) {
                resultExpression = add(
                    subtract(variableReporter("D" + n), mod(variableReporter("D" + n), 256)),
                    variableReporter("Source Value")
                );
            } else if (size === 2) {
                resultExpression = add(
                    subtract(variableReporter("D" + n), mod(variableReporter("D" + n), 65536)),
                    variableReporter("Source Value")
                );
            } else {
                resultExpression = variableReporter("Source Value");
            }

            var threshold = size === 1 ? 128 : (size === 2 ? 32768 : 2147483648);
            var setRegister = setVariable("D" + n, resultExpression);
            var setFlags = [
                setVariable("Zero Flag", equals(variableReporter("Source Value"), 0)),
                setVariable("Negative Flag", greaterEqual(variableReporter("Source Value"), threshold)),
                setVariable("Overflow Flag", 0),
                setVariable("Carry Flag", 0),
                setVariable("Supported", 1),
                setVariable("PC", add(variableReporter("Instruction PC"), variableReporter("Instruction Length")))
            ];
            fallback = [ifElse(equals(variableReporter("Destination Register"), n), [setRegister].concat(setFlags), fallback)];
        }
        return fallback;
    }

    function makeAddressRegisterWriteBody(size) {
        var fallback = [];
        for (var n = 7; n >= 0; n--) {
            var valueCommands = [];
            if (size === 2) {
                valueCommands.push(ifOnly(
                    greater(variableReporter("Source Value"), 32767),
                    [setVariable("Source Value", subtract(variableReporter("Source Value"), 65536))]
                ));
            }
            valueCommands.push(setVariable("A" + n, variableReporter("Source Value")));
            valueCommands.push(setVariable("Supported", 1));
            valueCommands.push(setVariable("PC", add(variableReporter("Instruction PC"), variableReporter("Instruction Length"))));
            fallback = [ifElse(equals(variableReporter("Destination Register"), n), valueCommands, fallback)];
        }
        return fallback;
    }

    function makeMoveInstructionBody(size) {
        var sourceMode = mod(floorReporter(divide(variableReporter("Opcode"), 8)), 8);
        var sourceRegister = mod(variableReporter("Opcode"), 8);
        var destinationMode = mod(floorReporter(divide(variableReporter("Opcode"), 64)), 8);
        var destinationRegister = mod(floorReporter(divide(variableReporter("Opcode"), 512)), 8);

        var setup = [
            setVariable("Operand Size", size),
            setVariable("EA Mode", sourceMode),
            setVariable("EA Register", sourceRegister),
            setVariable("Destination Mode", destinationMode),
            setVariable("Destination Register", destinationRegister),
            setVariable("Instruction Length", 2),
            setVariable("Source Value", 0),
            setVariable("Source Valid", 0),
            setVariable("Source Is Memory", 0),
            setVariable("Source PostIncrement", 0),
            setVariable("Memory Address", 0)
        ];

        var sourceDispatch = makeSourceEADispatch(size);
        var memoryRead = ifOnly(
            andCondition(
                equals(variableReporter("Source Valid"), 1),
                equals(variableReporter("Source Is Memory"), 1)
            ),
            makeMemoryReadBody(size)
        );
        var postIncrement = makePostIncrementBody();
        var normalizeSource = makeNormalizeSourceBody(size);

        // Destination mode 0 is Dn. Destination mode 1 is MOVEA, word/long only.
        var destinationDispatch = ifElse(
            equals(variableReporter("Destination Mode"), 0),
            makeDataRegisterWriteBody(size),
            [ifElse(
                andCondition(
                    equals(variableReporter("Destination Mode"), 1),
                    equals(variableReporter("Operand Size"), 1)
                ),
                [setVariable("Source Valid", 0)],
                [ifElse(
                    equals(variableReporter("Destination Mode"), 1),
                    makeAddressRegisterWriteBody(size),
                    [setVariable("Source Valid", 0)]
                )]
            )]
        );

        var invalidSource = [
            setVariable("Fault PC", variableReporter("Instruction PC")),
            setVariable("Fault Opcode", variableReporter("Opcode")),
            setVariable("Result", { literalText: "STOPPED: MOVE source/destination addressing mode is not supported by this prototype." }),
            setVariable("Halted", 1)
        ];

        var afterSource = [memoryRead, postIncrement].concat(normalizeSource);
        afterSource.push(ifElse(
            equals(variableReporter("Source Valid"), 1),
            [destinationDispatch],
            invalidSource
        ));

        return setup.concat(sourceDispatch).concat(afterSource);
    }

    var moveByteBody = makeMoveInstructionBody(1);
    var moveWordBody = makeMoveInstructionBody(2);
    var moveLongBody = makeMoveInstructionBody(4);

    /* =====================================================
       UNSUPPORTED INSTRUCTION
       ===================================================== */

    var unsupportedBody = [
        setVariable("Fault PC", variableReporter("Instruction PC")),
        setVariable("Fault Opcode", variableReporter("Opcode")),
        setVariable("Result", { literalText: "STOPPED: unsupported opcode. Check Fault PC and Fault Opcode." }),
        setVariable("Halted", 1)
    ];

    /* =====================================================
       OPCODE DECODER
       ===================================================== */

    var opcodeReporter = variableReporter("Opcode");
    var isNOP = equals(opcodeReporter, 0x4E71);

    var moveqHighByte = makeHighOpcodeByte();
    var isMOVEQ = andCondition(greaterEqual(moveqHighByte, 0x70), lessEqual(makeHighOpcodeByte(), 0x77));

    var branchLowByte = mod(variableReporter("Opcode"), 256);
    var branchLowIsZero = equals(branchLowByte, 0);
    var branchHighMatches = equals(makeHighOpcodeByte(), 0x60);
    var isShortBRA = andCondition(branchHighMatches, equals(branchLowIsZero, 0));

    var isShortBNE = andCondition(
        equals(makeHighOpcodeByte(), 0x66),
        greater(mod(variableReporter("Opcode"), 256), 0)
    );

    var isTST = equals(makeHighOpcodeByte(), 0x4A);

    var leaHigh = makeHighOpcodeByte();
    var isLEAHighInRange = andCondition(greaterEqual(leaHigh, 0x41), lessEqual(makeHighOpcodeByte(), 0x4F));
    var isLEAHighOdd = equals(mod(makeHighOpcodeByte(), 2), 1);
    var isLEALowByte = equals(mod(variableReporter("Opcode"), 256), 0xFA);
    var isLEA = andCondition(isLEAHighInRange, andCondition(isLEAHighOdd, isLEALowByte));

    var isMOVEMWord = equals(variableReporter("Opcode"), 0x4C9D);
    var isMOVEMLong = equals(variableReporter("Opcode"), 0x4CDD);

    var topNibbleForMove = makeTopOpcodeNibble();
    var isMOVEByte = equals(topNibbleForMove, 1);
    var isMOVELong = equals(makeTopOpcodeNibble(), 2);
    var isMOVEWord = equals(makeTopOpcodeNibble(), 3);

    var otherInstructionDispatch = ifElse(
        isTST,
        tstBody,
        [ifElse(
            isLEA,
            leaBody,
            [ifElse(isMOVEMWord, movemWordBody, [ifElse(isMOVEMLong, movemLongBody, unsupportedBody)])]
        )]
    );

    var branchDispatch = ifElse(
        isShortBRA,
        branchBody,
        [ifElse(isShortBNE, bneBody, [otherInstructionDispatch])]
    );

    var moveqDispatch = ifElse(isMOVEQ, moveqBody, [branchDispatch]);
    var moveDispatch = ifElse(
        isMOVEByte,
        moveByteBody,
        [ifElse(isMOVELong, moveLongBody, [ifElse(isMOVEWord, moveWordBody, [moveqDispatch])])]
    );

    var opcodeDispatch = ifElse(isNOP, nopBody, [moveDispatch]);

    /* =====================================================
       CPU EXECUTION LOOP
       ===================================================== */

    var pcAtLeastZero = greaterEqual(variableReporter("PC"), 0);
    var pcEndWithinROM = lessEqual(add(variableReporter("PC"), 2), embeddedROM.length);
    var pcValid = andCondition(pcAtLeastZero, pcEndWithinROM);

    var outOfRangeBody = [
        setVariable("Fault PC", variableReporter("PC")),
        setVariable("Result", { literalText: "STOPPED: PC reached outside the embedded ROM range." }),
        setVariable("Halted", 1)
    ];

    var executeIfValid = ifElse(
        pcValid,
        [
            setVariable("Instruction PC", variableReporter("PC")),
            setVariable("Supported", 0),
            changeVariable("Steps", 1),
            fetchOpcode,
            opcodeDispatch,
            ifOnly(
                andCondition(
                    equals(variableReporter("Supported"), 0),
                    equals(variableReporter("Halted"), 0)
                ),
                [
                    setVariable("Fault PC", variableReporter("Instruction PC")),
                    setVariable("Fault Opcode", variableReporter("Opcode")),
                    setVariable("Result", { literalText: "STOPPED: unsupported opcode. Check Fault PC and Fault Opcode." }),
                    setVariable("Halted", 1)
                ]
            ),
            ifOnly(
                andCondition(greaterEqual(variableReporter("Steps"), CPU_STEP_LIMIT), equals(variableReporter("Halted"), 0)),
                [
                    setVariable("Result", { literalText: "Stopped at the instruction safety limit." }),
                    setVariable("Halted", 1)
                ]
            )
        ],
        outOfRangeBody
    );

    var executionGuard = ifOnly(equals(variableReporter("Halted"), 0), [executeIfValid]);
    var repeat = addBlock("control_repeat", { TIMES: [1, [4, String(CPU_STEP_LIMIT)]] });
    var repeatBody = chain([executionGuard], repeat);
    blocks[repeat].inputs.SUBSTACK = [2, repeatBody];

    /* Initialize CPU state. */

    var initialPC = analysis.resetVector !== null ? analysis.resetVector : 0;
    var initialSP = analysis.initialStackPointer !== null ? analysis.initialStackPointer : 0;
    var initialization = [
        setVariable("PC", initialPC),
        setVariable("Opcode", 0),
        setVariable("Immediate", 0),
        setVariable("Register", 0),
        setVariable("Register Mask", 0),
        setVariable("Transfer Count", 0),
        setVariable("Steps", 0),
        setVariable("Halted", 0),
        setVariable("Instruction PC", initialPC),
        setVariable("Fault PC", 0),
        setVariable("Fault Opcode", 0),
        setVariable("Supported", 0),
        setVariable("Zero Flag", 0),
        setVariable("Negative Flag", 0),
        setVariable("Overflow Flag", 0),
        setVariable("Carry Flag", 0),
        setVariable("Memory Address", 0),
        setVariable("Memory Value", 0),
        setVariable("EA Mode", 0),
        setVariable("EA Register", 0),
        setVariable("Destination Mode", 0),
        setVariable("Destination Register", 0),
        setVariable("Operand Size", 0),
        setVariable("Instruction Length", 2),
        setVariable("Source Value", 0),
        setVariable("Source Valid", 0),
        setVariable("Source Is Memory", 0),
        setVariable("Source PostIncrement", 0),
        setVariable("Result", { literalText: "CPU running..." })
    ];

    registers.forEach(function (name) { initialization.push(setVariable(name, 0)); });
    for (var a = 0; a < 7; a++) initialization.push(setVariable("A" + a, 0));
    initialization.push(setVariable("A7", initialSP));
    initialization.push(repeat);

    var limitCheck = ifOnly(
        equals(variableReporter("Halted"), 0),
        [setVariable("Result", { literalText: "Stopped at the instruction safety limit." })]
    );

    var sayResult = addBlock("looks_sayforsecs");
    setInput(sayResult, "MESSAGE", variableReporter("Result"), "text");
    setLiteral(sayResult, "SECS", 8);

    var hat = addBlock("event_whenflagclicked", {}, {}, true);
    var script = initialization.concat([limitCheck, sayResult]);
    chain(script, hat);
    blocks[hat].next = script[0];
    blocks[script[0]].parent = hat;

    /* Scratch project metadata. */

    var variables = {};
    variableNames.forEach(function (name) {
        var value = 0;
        if (name === "PC") value = initialPC;
        if (name === "A7") value = initialSP;
        if (name === "Result") value = "Ready. Click the green flag.";
        variables[variableIds[name]] = [name, value];
    });

    var lists = {};
    lists[romListId] = ["ROM Data (first 64 KiB)", embeddedROM];

    var monitorNames = [
        "PC", "Opcode", "Immediate", "Register", "Register Mask", "Transfer Count",
        "D0", "D1", "D2", "D3", "D4", "D5", "D6", "D7",
        "A0", "A1", "A2", "A3", "A4", "A5", "A6", "A7",
        "Steps", "Halted", "Instruction PC", "Fault PC", "Fault Opcode", "Supported",
        "Zero Flag", "Negative Flag", "Overflow Flag", "Carry Flag",
        "Memory Address", "Memory Value", "EA Mode", "EA Register",
        "Destination Mode", "Destination Register", "Operand Size", "Instruction Length",
        "Source Value", "Source Valid", "Result"
    ];

    var monitors = [];
    monitorNames.forEach(function (name, index) {
        var isResult = name === "Result";
        monitors.push({
            id: variableIds[name],
            mode: "default",
            opcode: "data_variable",
            params: { VARIABLE: name },
            spriteName: null,
            value: isResult ? "Ready. Click the green flag." : (name === "PC" ? initialPC : 0),
            width: isResult ? 360 : 110,
            height: 24,
            x: 5,
            y: 5 + index * 26,
            visible: true,
            sliderMin: 0,
            sliderMax: 100,
            isDiscrete: true
        });
    });

    var svg = createDiagnosticSVG(analysis, embeddedROM.length);

    return {
        targets: [{
            isStage: true,
            name: "Stage",
            variables: variables,
            lists: lists,
            broadcasts: {},
            blocks: blocks,
            comments: {},
            currentCostume: 0,
            costumes: [{
                assetId: "ff3f2e0196df3c7d286c4c13e441b003",
                name: "Genesis2SB3 v1.5 CPU",
                bitmapResolution: 1,
                md5ext: "ff3f2e0196df3c7d286c4c13e441b003.svg",
                dataFormat: "svg",
                rotationCenterX: 240,
                rotationCenterY: 180
            }],
            sounds: [],
            volume: 100,
            layerOrder: 0,
            tempo: 60,
            videoTransparency: 50,
            videoState: "off",
            textToSpeechLanguage: null
        }],
        monitors: monitors,
        extensions: [],
        meta: {
            semver: "3.0.0",
            vm: "11.3.0",
            agent: "Genesis2SB3 v1.5 68000 MOVE Subset Prototype"
        },
        _diagnosticSVG: svg
    };
}

/* =========================================================
   STAGE COSTUME
   ========================================================= */

function createDiagnosticSVG(analysis, embeddedBytes) {
    var title = analysis ? shorten(analysis.title, 36) : "Unknown ROM";
    function text(x, y, value, color, size, anchor) {
        return '<text x="' + x + '" y="' + y + '" text-anchor="' + (anchor || "start") +
            '" font-family="Arial,sans-serif" font-size="' + (size || 12) + '" fill="' + color + '">' +
            escapeXML(value) + "</text>";
    }
    return '<svg xmlns="http://www.w3.org/2000/svg" width="480" height="360" viewBox="0 0 480 360">' +
        '<rect width="480" height="360" fill="#202020"/>' +
        '<rect x="10" y="10" width="460" height="340" fill="#101010" stroke="#fff" stroke-width="2"/>' +
        text(240, 36, "GENESIS2SB3 v1.5", "#ffffff", 24, "middle") +
        text(240, 56, "68000 MOVE INSTRUCTION EXPANSION", "#aaaaaa", 11, "middle") +
        text(24, 88, "ROM TITLE", "#ffffff", 12) +
        text(456, 88, title, "#55ff88", 12, "end") +
        text(24, 112, "ROM SIZE", "#ffffff", 12) +
        text(456, 112, analysis.fileSizeFormatted, "#55ff88", 12, "end") +
        text(24, 136, "RESET VECTOR", "#ffffff", 12) +
        text(456, 136, hex(analysis.resetVector, 8), "#55ff88", 12, "end") +
        text(24, 160, "EMBEDDED ROM", "#ffffff", 12) +
        text(456, 160, formatBytes(embeddedBytes), "#55ff88", 12, "end") +
        '<line x1="22" y1="178" x2="458" y2="178" stroke="#444"/>' +
        text(240, 207, "SUPPORTED INSTRUCTIONS", "#ffffff", 15, "middle") +
        text(36, 232, "NOP / MOVEQ / BRA / BNE", "#55ff88", 12) +
        text(36, 252, "TST / LEA / MOVEM startup subset", "#55ff88", 12) +
        text(36, 272, "MOVE.B / MOVE.W / MOVE.L to Dn", "#55ff88", 12) +
        text(36, 292, "MOVEA.W / MOVEA.L to An", "#55ff88", 12) +
        text(240, 322, "Experimental CPU subset — not a full emulator", "#ffaa44", 11, "middle") +
        text(240, 338, "No general memory writes, graphics, or sound", "#aaaaaa", 9, "middle") +
        "</svg>";
}

/* =========================================================
   BUILD .SB3
   ========================================================= */

async function buildSB3() {
    if (!currentROM) {
        setStatus("Please load a Genesis ROM first.");
        return;
    }
    if (typeof JSZip === "undefined") {
        setStatus("ERROR: JSZip is not loaded.");
        console.error("JSZip is undefined. Load jszip.min.js before app.js.");
        return;
    }

    try {
        if (compileButton) compileButton.disabled = true;
        show(progressContainer);
        hide(result);
        setProgress(5, "Reading ROM...");

        var buffer = await currentROM.arrayBuffer();
        var romBytes = new Uint8Array(buffer);
        setProgress(15, "Analyzing Genesis header...");
        currentAnalysis = analyzeGenesisROM(romBytes);
        printAnalysis(currentAnalysis);

        console.group("Genesis2SB3 v1.5 — ROM diagnostic near reset vector");
        var resetPC = currentAnalysis.resetVector;
        console.log("Reset PC:", resetPC, "hex:", hex(resetPC, 8));
        if (resetPC !== null && resetPC >= 0 && resetPC < romBytes.length) {
            var diagnosticStart = Math.max(0, resetPC - 16);
            var diagnosticEnd = Math.min(romBytes.length, resetPC + 48);
            for (var offset = diagnosticStart; offset < diagnosticEnd; offset += 2) {
                var highByte = romBytes[offset];
                var lowByte = offset + 1 < romBytes.length ? romBytes[offset + 1] : 0;
                console.log(
                    hex(offset, 8),
                    "bytes:", hex(highByte, 2), hex(lowByte, 2),
                    "word:", hex((highByte << 8) | lowByte, 4)
                );
            }
        } else {
            console.error("Reset vector is outside the uploaded ROM.");
        }
        console.groupEnd();

        if (romStatus) romStatus.textContent = "Analyzed: " + currentAnalysis.title;
        setProgress(30, "Preparing ROM data...");
        var embeddedSize = Math.min(romBytes.length, ROM_EMBED_LIMIT);
        console.log("ROM size:", romBytes.length, "bytes. Embedding:", embeddedSize, "bytes.");

        setProgress(45, "Generating Scratch CPU interpreter...");
        var project = buildScratchProject(currentAnalysis, romBytes);
        var svg = project._diagnosticSVG;
        delete project._diagnosticSVG;
        var projectText = JSON.stringify(project);

        setProgress(60, "Creating JSZip archive...");
        var zip = new JSZip();
        zip.file("project.json", projectText);
        zip.file("ff3f2e0196df3c7d286c4c13e441b003.svg", svg);

        var blob = await zip.generateAsync({
            type: "blob",
            mimeType: "application/x.scratch.sb3",
            compression: "DEFLATE"
        }, function (metadata) {
            setProgress(60 + metadata.percent * 0.35, "Building SB3 archive...");
        });

        var archiveBytes = new Uint8Array(await blob.arrayBuffer());
        if (archiveBytes[0] !== 80 || archiveBytes[1] !== 75) {
            throw new Error("JSZip did not produce a valid ZIP archive.");
        }
        console.log("SB3 ZIP signature verified. Archive size:", formatBytes(archiveBytes.length));

        if (currentDownloadURL) URL.revokeObjectURL(currentDownloadURL);
        currentDownloadURL = URL.createObjectURL(blob);

        if (downloadButton) {
            downloadButton.onclick = function () {
                if (!currentDownloadURL) return;
                var link = document.createElement("a");
                link.href = currentDownloadURL;
                link.download = "Genesis2SB3-v1.5-CPU-diagnostics.sb3";
                document.body.appendChild(link);
                link.click();
                link.remove();
            };
        }

        setProgress(100, "Scratch CPU prototype generated.");
        if (resultText) {
            resultText.textContent =
                "Genesis2SB3 v1.5 generated successfully. Import the SB3 into Scratch and click the green flag. " +
                "It supports the tested startup subset plus MOVE.B/W/L source addressing into Dn and MOVEA.W/L into An. " +
                "General memory destinations and full Genesis hardware are not implemented. Embedded ROM bytes: " + embeddedSize + ".";
        }
        show(result);
        setStatus("v1.5 SB3 generated. Import it into Scratch to test CPU diagnostics.");
        console.log(
            "Genesis2SB3 v1.5 generated.",
            "Reset vector:", hex(currentAnalysis.resetVector, 8),
            "Embedded ROM bytes:", embeddedSize,
            "Generated Scratch blocks:", Object.keys(project.targets[0].blocks).length
        );
    } catch (error) {
        console.error("Genesis2SB3 build error:", error);
        setStatus("Build failed: " + error.message);
        if (progressText) progressText.textContent = "Build failed.";
    } finally {
        if (compileButton && currentROM) compileButton.disabled = false;
    }
}

if (compileButton) compileButton.addEventListener("click", buildSB3);
