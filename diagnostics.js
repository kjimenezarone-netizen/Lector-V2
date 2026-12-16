
/* Diagnóstico técnico con lista cerrada de campos:
   nunca copiar valores o nombres de fuentes. */

const Diagnostics = {
    build(datasets, moduleName, rejectedSources = 0, schemaIssues = []) {
        return {
            diagnosticVersion: '1.1',
            parserVersion: typeof ReaderConfig === 'undefined'
                ? null
                : ReaderConfig.version,
            module: moduleName,
            generatedAt: new Date().toISOString(),
            processedSources: datasets.length,
            rejectedSources,

            processedRecords: datasets.reduce(
                (n, d) => n + d.records.length, 0
            ),

            problematicRows: datasets.reduce(
                (n, d) => n + d.diagnostics.length, 0
            ),

            discardedRecords: 0,

            schemaIssues: schemaIssues.map(
                ({ type, code }) => ({ type, code })
            ),

            limitation: 'Los conteos describen únicamente fuentes procesadas. Las fuentes rechazadas no se contabilizan como registros. No evalúa infracciones ni certifica validez semántica.',

            sources: datasets.map((dataset, index) => {
                const columns = dataset.columns.map(column => {
                    let empty = 0;
                    let missing = 0;

                    dataset.records.forEach(record => {
                        const value = record.rawCells[column.index];

                        if (value === undefined) missing++;
                        else if (!value.trim()) empty++;
                    });

                    return {
                        position: column.index + 1,
                        hasHeader: Boolean(column.rawHeader?.trim()),
                        emptyValues: empty,
                        missingValues: missing
                    };
                });

                return {
                    sourceId: `source_${index + 1}`,
                    type: dataset.type,
                    encoding: dataset.encoding || 'unknown',
                    headerRow: dataset.headerRow,
                    headerColumns: dataset.rawHeaders.length,
                    retainedColumns: dataset.columns.length,
                    records: dataset.records.length,

                    rowsWithColumnMismatch: dataset.diagnostics.map(d => ({
                        row: d.sourceRow,
                        expectedColumns: d.expected,
                        actualColumns: d.actual
                    })),

                    columns
                };
            })
        };
    }
};

if (typeof module !== 'undefined' && module.exports) {
    module.exports = Diagnostics;
}
