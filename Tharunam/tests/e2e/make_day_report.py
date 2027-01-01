# Writes day-report.xlsx: a made-up day in the layout of Petpooja's "Outlet-Item Wise Report (Row)". Run again only if the layout changes.
import openpyxl, pathlib
L = [("E2E Court", "Juice-JW", "E2E Shake & Cream", 2, 200, 0, 10), ("E2E Court", "Chaats-M", "E2E Puri", 3, 150, 0, 7.5), ("E2E Court", "Filter Coffee", "E2E Coffee", 10, 400, 20, 19),
     ("E2E Momos", "Steam", "E2E Momo", 4, 600, 0, 30), ("E2E Momos", "Fried", "E2E Momo", 1, 180, 0, 9), ("E2E Visitor", "Any", "E2E Dosa", 1, 90, 0, 4.5)]
N = [("E2E Court", "Filter Coffee", "Water Bottle", 5, 100, 0, 0)]
ws = (wb := openpyxl.Workbook()).active
row = lambda l: list(l) + [l[4] - l[5] + l[6], None]
tot = lambda ls: [None] * 3 + [sum(l[3] for l in ls), sum(l[4] for l in ls), sum(l[5] for l in ls), sum(l[6] for l in ls), sum(l[4] - l[5] + l[6] for l in ls), None]
for r in [["Date:", "2026-11-20 to 2026-11-20"], ["Name:", "Outlet-Item Wise Report (Row)"], [], [], ["Taxable", "Restaurant", "Category", "Item", "Qty", "My Amount", "Discount", "Tax", "Gross Sales", "Sap Code"],
          ["Total"] + tot(L + N), ["Min."] + tot(N), ["Taxable"] + row(L[0]), *([""] + row(l) for l in L[1:]), ["Sub Total"] + tot(L), ["Non-Taxable"] + row(N[0]), ["Sub Total"] + tot(N)]: ws.append(r)
wb.save(pathlib.Path(__file__).with_name("day-report.xlsx"))
