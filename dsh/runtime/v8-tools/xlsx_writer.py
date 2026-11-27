"""Author a local workbook while keeping submitted cell values and types."""
import json
from pathlib import Path

from openpyxl import Workbook
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter


def write_xlsx(job):
    sheets = json.loads(Path(job["input"]).read_text(encoding="utf-8"))
    book = Workbook()
    book.remove(book.active)
    for spec in sheets:
        sheet = book.create_sheet(spec["name"])
        rows = spec["raw"]
        header = spec.get("headerRow", 1)
        columns = len(rows[header - 1])
        for row_index, row in enumerate(rows, 1):
            for column, value in enumerate(row, 1):
                cell = sheet.cell(row_index, column, value)
                if isinstance(value, str):
                    # Excel formulas must never be inferred from material text.
                    cell.data_type = "s"
                elif row_index > header and isinstance(value, (float, int)) and not isinstance(value, bool):
                    label = rows[header - 1][column - 1].lower()
                    if any(term in label for term in ("金额", "amount", "price", "cost", "spend")):
                        cell.number_format = "#,##0.00"
                cell.alignment = Alignment(wrap_text=True, vertical="top")
                if row_index == header:
                    cell.font = Font(bold=True)
                    cell.fill = PatternFill("solid", fgColor="E6EEF5")
            sheet.row_dimensions[row_index].height = 30
        for column, label in enumerate(rows[header - 1], 1):
            sheet.column_dimensions[get_column_letter(column)].width = 42 if "名称" in label or label == "来源说明" else 24
        for row_index in range(1, header):
            if columns > 1:
                sheet.merge_cells(start_row=row_index, start_column=1, end_row=row_index, end_column=columns)
        for row_index, column in spec.get("highlight", []):
            sheet.cell(row_index, column).fill = PatternFill("solid", fgColor="FFF0CE")
        sheet.freeze_panes = f"A{header + 1}"
    book.save(job["output"])
    book.close()
    return {"sheets": len(sheets)}
