from pathlib import Path
from reportlab.pdfgen import canvas
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.platypus import Paragraph, Table, TableStyle
from reportlab.lib import colors
from reportlab.lib.utils import ImageReader

ROOT = Path(__file__).resolve().parents[1]

OUT = ROOT / 'deliverables/SWEN383_P2_Tabletec.pdf'
UML = ROOT / 'docs/uml/part2'
W,H=A4
LEFT=46; RIGHT=W-46; WIDTH=RIGHT-LEFT
style=ParagraphStyle('body',fontName='Times-Roman',fontSize=11,leading=14,spaceAfter=7)
small=ParagraphStyle('small',parent=style,fontSize=9.2,leading=11.5)
cell=ParagraphStyle('cell',parent=style,fontSize=10,leading=12)
heading=ParagraphStyle('heading',fontName='Helvetica-Bold',fontSize=12,leading=15)

class Report:
    def __init__(self):
        OUT.parent.mkdir(parents=True,exist_ok=True)
        self.c=canvas.Canvas(str(OUT),pagesize=A4)
        self.c.setTitle('Tabletec - SWEN383 Part 2: Implementation and Final Design')
        self.c.setAuthor('Amar Ismaili, Fabian Berisha, Yll Morina')
        self.c.setSubject('Restaurant reservations: refined UML, Strategy, Builder and Observer')
        self.page=0
    def start(self,title):
        if self.page:self.c.showPage()
        self.page+=1;self.y=H-47
        self.c.setFont('Helvetica',8.5);self.c.drawString(LEFT,H-27,'SWEN-383  |  TABLETEC  |  PART 2')
        self.c.setStrokeColor(colors.black);self.c.setLineWidth(.5);self.c.line(LEFT,39,RIGHT,39)
        self.c.setFont('Helvetica',8);self.c.drawString(LEFT,26,'Amar Ismaili / Fabian Berisha / Yll Morina')
        self.c.drawRightString(RIGHT,26,f'{self.page} / 5')
        self.c.setFont('Helvetica-Bold',17);self.c.drawString(LEFT,self.y,title);self.y-=25
    def text(self,text,sty=style,gap=6):
        p=Paragraph(text,sty);_,h=p.wrap(WIDTH,1000)
        if self.y-h<49:raise RuntimeError(f'Page {self.page} overflow: {self.y-h:.1f}; {text[:60]}')
        p.drawOn(self.c,LEFT,self.y-h);self.y-=h+gap
    def sub(self,text):self.text(text,heading,5)
    def image(self,name,caption,maxheight=None):
        im=ImageReader(str(UML/(name+'.png')));iw,ih=im.getSize();w=WIDTH;h=w*ih/iw
        if maxheight and h>maxheight:w*=maxheight/h;h=maxheight
        if self.y-h<64:raise RuntimeError(f'Image overflows page {self.page}: {name}, y={self.y}, h={h}')
        self.c.drawImage(im,LEFT+(WIDTH-w)/2,self.y-h,width=w,height=h,mask='auto');self.y-=h+6
        self.text(caption,small,7)
    def table(self,rows,widths):
        data=[[Paragraph(x,cell) for x in row] for row in rows]
        t=Table(data,colWidths=widths,hAlign='LEFT')
        t.setStyle(TableStyle([('VALIGN',(0,0),(-1,-1),'TOP'),('LINEBELOW',(0,0),(-1,0),.6,colors.black),('LINEBELOW',(0,1),(-1,-1),.25,colors.HexColor('#BBBBBB')),('LEFTPADDING',(0,0),(-1,-1),4),('RIGHTPADDING',(0,0),(-1,-1),6),('TOPPADDING',(0,0),(-1,-1),5),('BOTTOMPADDING',(0,0),(-1,-1),5)]))
        _,h=t.wrap(WIDTH,1000)
        if self.y-h<49:raise RuntimeError(f'Table overflow on page {self.page}')
        t.drawOn(self.c,LEFT,self.y-h);self.y-=h+10
    def save(self):
        assert self.page==5
        self.c.save();print(OUT)

r=Report()
r.start('Tabletec: implementation and final design')
r.text('<b>Amar Ismaili, Fabian Berisha and Yll Morina</b><br/>SWEN-383 Software Design Principles and Patterns | Instructor: Valon Raca<br/>November 29, 2026',small,13)
r.sub('1. Project description')
r.text('Tabletec is our restaurant reservation and meal preorder service. We use <b>Brace e Vino</b>, an Italian restaurant concept, to demonstrate it. Guests choose a date, seating and party size, optionally add dishes, and receive a reservation reference and private management key. Staff review reservations, control menu availability and see pending kitchen quantities. Italian menu names have English translations; booking controls remain in English.')
r.sub('2. Scope')
r.table([
['<b>Included</b>','<b>Boundary or rule</b>'],
['Guest reservations','Availability, optional preorders, receipt lookup and cancellation before seating. Five tables: 2, 2, 4, 4 and 6 seats; parties of 1-6.'],
['Visit and menu rules','90-minute seatings at 18:00, 19:30 and 21:00; next 30 calendar days in Europe/Belgrade. Preorders close 60 minutes before seating.'],
['Staff operations','Shared local staff key; list bookings, aggregate pending kitchen portions, toggle menu availability, mark seated then completed.'],
['Excluded','Payments, delivery, table combinations, waitlists, booking edits, multi-restaurant onboarding and public deployment.']
],[126,WIDTH-126])
r.text('The browser displays advisory availability. The server rechecks table and meal capacity when confirming, owns all prices, and saves the reservation with its preorder atomically. This keeps our design focused on consistency and changeable responsibilities rather than external integrations.')
r.sub('3. Refined architecture and final UML')
r.image('architecture','Figure 1. Our implemented boundaries. server.mjs composes the dependencies; the application service does not import HTTP or SQLite.')
r.text('From Part 1, we extracted an actual HTTP boundary and application service, replaced the single-process JSON default with a SQLite adapter, and implemented concrete observers. The original report and UML remain available as our baseline.',small)
r.start('Final domain model')
r.image('domain','Figure 2. Persisted model and reservation class. The record stereotype identifies plain JavaScript objects; only Reservation is a class here. Description/category/diet/allergen catalog fields are omitted for readability.')
r.sub('Consistency rules')
r.text('Each reservation owns one guest contact and up to 20 distinct preorder lines. The builder copies line names, translations, pork flags, quantities and server-owned unit prices; a later catalog edit does not rewrite an earlier receipt. Totals use integer cents. A reservation can contain no meals.')
r.table([
['<b>Rule</b>','<b>Implementation consequence</b>'],
['Table occupancy','Only confirmed and seated bookings occupy a table for a date/seating. Selection runs again under the SQLite write lock.'],
['Kitchen capacity','All non-cancelled preorders count against the item limit for that seating. Completed meals still consume portions; cancelled meals release them.'],
['Lifecycle','confirmed -> seated -> completed; confirmed -> cancelled only before seating. Check-in cannot start early. Repeated cancellation returns the saved result without another event.'],
['Guest management','Lookup/cancellation require reference and private token. The application service removes tokens from staff lists; kitchen data and observer events omit private guest details.']
],[112,WIDTH-112])
r.text('RestaurantState is stored as one JSON payload inside SQLite. The object relationships above do not imply normalized SQL tables or a database uniqueness index. Every writer must use the transaction contract and domain rules.',small)
r.start('Applied patterns and our Part 1 risks')
r.image('patterns','Figure 3. Actual pattern participants. BookingObserver is a structural notify(event) contract, checked at subscription; it is not a JavaScript interface declaration. The service also receives its store, clock and fresh builder provider.')
r.sub('Strategy - allocation policy changes (R1)')
r.text('AvailabilityService delegates table choice to TableSelectionStrategy. SmallestSuitableTable selects the smallest sufficient free table; FirstSuitableTable respects candidate order. We can inject another policy without changing the booking workflow. Both return a suitable table or null and preserve input. <b>The policy does not prevent races:</b> checking and saving inside a SQLite transaction does. The extra abstraction is justified by the anticipated allocation-policy variation.')
r.sub('Builder - coherent optional preorders (R2)')
r.text('ReservationBuilder gathers guest, visit and preorder data, then validates completeness, creates identity/status, copies snapshots and calculates the total. BookingService checks catalog, cutoff and capacity inside the same transaction. A construction failure cannot leave a partial table booking. The fresh-builder provider avoids shared request state. This adds steps; a validated factory could be simpler if the reservation remained very small.')
r.sub('Observer - kitchen and logging coupling (R3)')
r.text('BookingEvents publishes only after commit. BookingLogListener records type/reference; KitchenBoard updates active preorders. Each receives a minimal cloned event without contact details or private tokens. Failures, including rejected listener Promises, are isolated; publish does not await asynchronous listeners. The kitchen board reconciles from saved bookings on startup and each read, recovering missed events. Events remain best-effort: a crash can lose a log or external notification. Reliable external delivery would need a transactional outbox and retries.')
r.start('Booking confirmation sequence')
r.image('booking-sequence','Figure 4. Actual creation flow: lock before reading, read the clock and validate within the callback, then commit before publishing. Domain failures map to 400/409; database failures roll back and publish nothing. HTTP returns a generic server error for an unexpected persistence failure.',maxheight=660)
r.start('Design principles, evaluation and limits')
r.sub('4. SOLID and GRASP')
r.text('<b>SRP / high cohesion:</b> HttpAdapter handles protocol details, BookingService coordinates use cases, AvailabilityService calculates capacity, the builder constructs, SqliteStore persists, and observers handle optional effects. The booking service still coordinates several closely related operations.')
r.text('<b>OCP and LSP:</b> allocation policies and observers can be added through their contracts. Shared policy tests verify suitable-or-null results and non-mutation. <b>ISP:</b> select(), notify(), and read()/transaction() keep contracts small. <b>DIP / low coupling:</b> the composition root injects storage, time, policy, events and the builder provider. An asynchronous store cannot silently replace this synchronous contract.')
r.text('<b>GRASP:</b> BookingService acts as Controller; AvailabilityService is Information Expert; the builder is Creator. The persistence adapter and event subject use Pure Fabrication and Indirection, while policy delegation uses Polymorphism and Protected Variations. These are layered responsibilities; we do not claim a full MVC framework.')
r.sub('5. Evaluation')
r.text('On November 29, 2026, <b>npm test passed all 37 tests</b> on Node 24.10.0: 19 baseline domain/JSON compatibility tests and 18 Part 2 SQLite, observer, concurrency and HTTP checks. Fixtures use temporary data. Checks cover persistence, rollback, forced write failure, one-time import, event isolation, kitchen recovery and credentials. New cases verify post-lock time boundaries, minimal event snapshots, rejected listener Promises, contact normalization and split UTF-8/oversized request bodies.')
r.text('Two independent-process tests compete for the last six-seat table and for limited meal portions. Each produces one saved booking and one conflict. The HTTP workflow checks booking, private-key rejection, token omission, pending kitchen quantities, cancellation, early check-in rejection and menu disablement. These results support the functional requirements; they are not a load benchmark or a proof for arbitrary direct database writes.')
r.sub('6. Tradeoffs and further patterns')
r.text('SQLite locks before reading, then commits or rolls back the whole JSON aggregate. This prevents stale capacity claims through our adapter, but serializes writes and rewrites the aggregate. A larger version should normalize storage and add database constraints. Contact errors retain selected meals; conflicts refresh choices. A loading guard prevents a second click, but network retries lack persistent idempotency. The shared staff key and localhost binding are demonstration controls; public use requires accounts, authorization, TLS and rate limiting. There is no payment or email integration.')
r.text('State could help if no-show, preparation and refund behavior enlarges the lifecycle; current guards are simpler. Command could support durable queued operations. A kitchen API wrapper could justify Adapter. We avoid a global Singleton because it hides dependencies and complicates tests. A builder provider alone is not GoF Factory Method, and an architectural HttpAdapter name alone does not establish the GoF Adapter pattern.')
r.sub('References and assistance')
r.text('Requirements: Valon Raca, November 15 project update and revised section calendar; SWEN-383 syllabus. Baseline: our Part 1 report. Repository: <link href="https://github.com/amar-i/Tabletec-Part1">github.com/amar-i/Tabletec-Part1</link>.<br/>Technical references: <link href="https://nodejs.org/download/release/v24.10.0/docs/api/sqlite.html">Node.js v24.10.0 SQLite API</link>; <link href="https://www.sqlite.org/lang_transaction.html">SQLite transaction documentation</link>.',small)
r.text('AI tools assisted with implementation, UML, tests and report drafting. We remain responsible for reviewing and understanding the submitted work.',small,0)
r.save()
