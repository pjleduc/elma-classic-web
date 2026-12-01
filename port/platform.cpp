// Browser platform layer for Elasto Mania (replaces F_WIN/W_V, W_DD, W_K,
// W_DI and W_SOUND2). The game's blocking loops are kept as they are; ASYNCIFY
// lets mv_check() and the frame flip yield to the browser.
#include "all.h"
#include "dik.h"
#include <emscripten.h>
#include <dirent.h>
#include <vector>
#include <string>
#include <algorithm>

// ---------------------------------------------------------------- globals
int Win_95 = 1;
int Margrafikus = 0;
int Nemkellint = 0;
unsigned long DwDXVersion = 0x700;
int Fordulnyomva = 0;
int Mostvoltegynemcurpos = 0;
int Locky0_alul = 0;

// ---------------------------------------------------------------- JS side
EM_JS( void, js_present, ( const unsigned char* rgba, int w, int h ), {
	Module.elmaPresent( rgba, w, h );
} );
// Game clock: stops while the app is in the background (see index.html).
EM_JS( double, js_now, ( void ), { return Module.elmaNow(); } );
// One frame; while the app is hidden this waits until it is visible again,
// so the game is paused rather than running blind.
EM_ASYNC_JS( void, js_wait_frame, ( void ), {
	await new Promise( function( r ) {
		if( document.hidden ) Module.elmaWhenVisible( r ); else requestAnimationFrame( function() { r(); } );
	} );
} );
EM_ASYNC_JS( void, js_fs_init, ( void ), { await Module.elmaFsInit(); } );
EM_JS( void, js_fs_dirty, ( const char* path ), { Module.elmaFsDirty( UTF8ToString( path ) ); } );
EM_JS( void, js_message, ( const char* t ), { Module.elmaMessage( UTF8ToString( t ) ); } );
EM_JS( double, js_audio_time, ( void ), { return Module.elmaAudioTime(); } );
EM_JS( void, js_audio_push, ( const short* s, int n ), { Module.elmaAudioPush( s, n ); } );
EM_JS( int, js_mouse, ( int* px, int* py ), {
	var m = Module.elmaMouse; HEAP32[px>>2] = m.x; HEAP32[py>>2] = m.y; return m.buttons;
} );

// ---------------------------------------------------------------- files
// The original opens paths like "Lev\\Ql01.lev" on a case-insensitive disk.
static char Pathbuf[4][512];
static int Pathkov = 0;

static int ci_find( const char* dir, const char* name, char* out ) {
	DIR* d = opendir( dir[0] ? dir : "." );
	if( !d ) return 0;
	struct dirent* e;
	int found = 0;
	while( (e = readdir( d )) ) {
		if( strcasecmp( e->d_name, name ) == 0 ) { strcpy( out, e->d_name ); found = 1; break; }
	}
	closedir( d );
	return found;
}

const char* elma_path( const char* p ) {
	char* out = Pathbuf[Pathkov++ & 3];
	char tmp[512];
	strncpy( tmp, p, 511 ); tmp[511] = 0;
	for( char* c = tmp; *c; c++ ) if( *c == '\\' ) *c = '/';
	// Resolve each component case-insensitively:
	out[0] = 0;
	char* save = NULL;
	int absolute = tmp[0] == '/';
	if( absolute ) strcpy( out, "/" );
	for( char* comp = strtok_r( tmp, "/", &save ); comp; comp = strtok_r( NULL, "/", &save ) ) {
		char real[256];
		if( strcmp( comp, "." ) == 0 ) continue;
		size_t len = strlen( out );
		if( len && out[len-1] != '/' ) { strcat( out, "/" ); }
		if( ci_find( out, comp, real ) ) strcat( out, real );
		else strcat( out, comp );
	}
	return out;
}

#undef fopen
#undef access
FILE* elma_fopen( const char* p, const char* m ) {
	FILE* f = fopen( elma_path( p ), m );
	if( f && (strchr( m, 'w' ) || strchr( m, 'a' ) || strchr( m, '+' )) ) js_fs_dirty( elma_path( p ) );
	return f;
}
int elma_access( const char* p, int mode ) {
	return access( elma_path( p ), mode );
}

// _findfirst emulation (DOS wildcard, case-insensitive):
static int wildmatch( const char* pat, const char* s ) {
	if( !*pat ) return !*s;
	if( *pat == '*' ) {
		for( ; ; s++ ) { if( wildmatch( pat+1, s ) ) return 1; if( !*s ) return 0; }
	}
	if( !*s ) return 0;
	if( *pat == '?' || tolower( *pat ) == tolower( *s ) ) return wildmatch( pat+1, s+1 );
	return 0;
}
struct findstate { std::vector<std::string> names; size_t pos; };
static findstate* Finds[8];

static int fill( long h, struct _finddata_t* fd ) {
	findstate* f = Finds[h];
	if( !f || f->pos >= f->names.size() ) return -1;
	memset( fd, 0, sizeof( *fd ) );
	strncpy( fd->name, f->names[f->pos++].c_str(), 259 );
	return 0;
}
long _findfirst( const char* pattern, struct _finddata_t* fd ) {
	char tmp[512];
	strncpy( tmp, pattern, 511 ); tmp[511] = 0;
	for( char* c = tmp; *c; c++ ) if( *c == '\\' ) *c = '/';
	char* slash = strrchr( tmp, '/' );
	const char* pat = tmp;
	const char* dir = ".";
	if( slash ) { *slash = 0; pat = slash+1; dir = elma_path( tmp ); }
	DIR* d = opendir( dir );
	if( !d ) return -1;
	long h = -1;
	for( int i = 0; i < 8; i++ ) if( !Finds[i] ) { h = i; break; }
	if( h < 0 ) { closedir( d ); return -1; }
	findstate* f = new findstate; f->pos = 0;
	struct dirent* e;
	while( (e = readdir( d )) ) {
		if( e->d_name[0] == '.' ) continue;
		if( wildmatch( pat, e->d_name ) ) f->names.push_back( e->d_name );
	}
	closedir( d );
	std::sort( f->names.begin(), f->names.end() );
	Finds[h] = f;
	if( fill( h, fd ) != 0 ) { delete f; Finds[h] = NULL; return -1; }
	return h;
}
int _findnext( long h, struct _finddata_t* fd ) {
	if( h < 0 || h >= 8 ) return -1;
	return fill( h, fd );
}
int _findclose( long h ) {
	if( h < 0 || h >= 8 || !Finds[h] ) return -1;
	delete Finds[h]; Finds[h] = NULL;
	return 0;
}

// ---------------------------------------------------------------- time
static double Lastyield = 0;

static void yieldframe( void ) {
	js_wait_frame();
	Lastyield = js_now();
}

double mv_getsec( void ) { return js_now()/1000.0; }

static double Startido = 0;
double mv_stopperido( void ) { return js_now()*0.182 - Startido; }
void mv_startstopper( void ) { Startido = js_now()*0.182; }
void getbiostort( unsigned short* pbios, unsigned short* ptort ) {
	double t = js_now();
	*pbios = (unsigned short)(t/54.9);
	*ptort = (unsigned short)((long)(t*1193.18) & 0xffff);
}
int s_random( int maximum ) { return rand()%maximum; }

// ---------------------------------------------------------------- display
// The riding view can be wider than 640 to fill a phone screen. Menus and
// everything else still draw 640x480, centred when shown over a wide frame.
#define MAXSZEL (1120)
int Jatekszel = 640;   // width used for the riding view (set from JS)
int Szeleslock = 0;    // set by the renderer just before it locks a riding frame
int Curszel = 640;     // width of the frame currently in the buffer
static unsigned char Frame[MAXSZEL*480];
static unsigned char* Mutbuffer[480];
static unsigned int Rgba[MAXSZEL*480];
static unsigned int Curpal[256];
static int Bufflocked = 0;

// Screen edges hidden by the notch / rounded corners, in game pixels (from the page).
int Safebal = 0, Safejobb = 0;
extern "C" EMSCRIPTEN_KEEPALIVE void elma_setsafe( int bal, int jobb ) {
	Safebal = bal < 0 ? 0 : bal > 200 ? 200 : bal;
	Safejobb = jobb < 0 ? 0 : jobb > 200 ? 200 : jobb;
}

extern "C" EMSCRIPTEN_KEEPALIVE void elma_setwidth( int w ) {
	w &= ~7;
	if( w < 640 ) w = 640;
	if( w > MAXSZEL ) w = MAXSZEL;
	Jatekszel = w;
}

// Set while the frame was last drawn through the front buffer by 640-wide
// code over a riding frame: then only the centred 4:3 part is shown.
static int Frontmode = 0;
// Set while the buffer holds a full-width menu picture: 640-wide drawing on
// top of it (dialogs, messages) keeps the menu background at the sides.
static int Menuhatter = 0;

static void present( void ) {
	if( Frontmode && Curszel > 640 ) {
		int off = (Curszel-640)/2;
		for( int y = 0; y < 480; y++ ) {
			unsigned char* src = &Frame[y*Curszel + off];
			unsigned int* dst = &Rgba[y*640];
			for( int x = 0; x < 640; x++ ) dst[x] = Curpal[src[x]];
		}
		js_present( (const unsigned char*)Rgba, 640, 480 );
		return;
	}
	int n = Curszel*480;
	for( int i = 0; i < n; i++ ) Rgba[i] = Curpal[Frame[i]];
	js_present( (const unsigned char*)Rgba, Curszel, 480 );
}

static unsigned char** setuprows( int offset ) {
	for( int y = 0; y < 480; y++ )
		Mutbuffer[Locky0_alul ? 480-1-y : y] = &Frame[y*Curszel + offset];
	return Mutbuffer;
}

void ddinit( void ) { Margrafikus = 1; }
void ddfinish( void ) { }

unsigned char** lockbackbuffer( int fizikai ) {
	fizikai++;
	if( Bufflocked ) hiba( "lockbackbuffer-ben Bufflocked!" );
	Bufflocked = 1;
	extern double Lastride;
	if( Szeleslock ) Lastride = js_now();
	Curszel = Szeleslock ? Jatekszel : 640;
	Szeleslock = 0;
	Frontmode = 0;
	Menuhatter = 0;
	return setuprows( 0 );
}
void unlockbackbuffer( void ) {
	if( !Bufflocked ) hiba( "unlockbackbuffer-ben !Bufflocked!" );
	Bufflocked = 0;
	present();
	// The flip waited for the vertical retrace; do the same with the browser:
	if( Waitforretrace ) yieldframe();
}
unsigned char** lockfrontbuffer( void ) {
	if( Bufflocked ) hiba( "lockfrontbuffer-ben Bufflocked!" );
	Bufflocked = 1;
	// Front-buffer drawing is 640 wide: centre it. Over a full-width menu the
	// sides stay as they are; over a riding frame only the 4:3 part is shown.
	Frontmode = !Menuhatter;
	return setuprows( (Curszel-640)/2 );
}
// Full-width front copy (menus drawn at the screen's width, see MENUKEP.CPP).
unsigned char** lockfrontbuffer_szeles( int w ) {
	if( Bufflocked ) hiba( "lockfrontbuffer_szeles-ben Bufflocked!" );
	if( w < 640 ) w = 640;
	if( w > MAXSZEL ) w = MAXSZEL;
	Bufflocked = 1;
	Curszel = w;
	Frontmode = 0;
	Menuhatter = 1;
	return setuprows( 0 );
}

void unlockfrontbuffer( void ) {
	if( !Bufflocked ) hiba( "unlockbackbuffer-ben !Bufflocked!" );
	Bufflocked = 0;
	present();
}

ddpal::ddpal( unsigned char* tomb ) {
	unsigned int* p = new unsigned int[256];
	for( int i = 0; i < 256; i++ ) {
		unsigned r = (tomb[3*i]<<2) & 0xff, g = (tomb[3*i+1]<<2) & 0xff, b = (tomb[3*i+2]<<2) & 0xff;
		p[i] = 0xff000000u | (b<<16) | (g<<8) | r;
	}
	pddpal = p;
}
ddpal::~ddpal( void ) { delete[] (unsigned int*)pddpal; }
void ddpal::set( void ) {
	memcpy( Curpal, pddpal, sizeof( Curpal ) );
	if( !Bufflocked ) present();
}

// ---------------------------------------------------------------- keyboard
// Live key state written from JS, latched so a quick tap between two polls
// still registers as a press.
static unsigned char Keylive[256];
static unsigned char Keylatch[256];

extern "C" EMSCRIPTEN_KEEPALIVE void elma_key( int dik, int down ) {
	if( dik <= 0 || dik > 255 ) return;
	Keylive[dik] = down ? 0x80 : 0;
	if( down ) Keylatch[dik] = 0x80;
}

// Typed text (on-screen keyboard) goes straight into the character queue
// that mk_getextchar() reads, so fast typing keeps its order and case.
static int Buffer[30];
static int Charszam = 0;
extern "C" EMSCRIPTEN_KEEPALIVE void elma_char( int c ) {
	if( Charszam < 30 ) Buffer[Charszam++] = c;
}

// Taps on the game picture (640x480 coordinates). In a menu they pick a
// line; on other screens (title, messages, name entry) they act as Enter;
// while riding they are ignored (the on-screen buttons do the driving).
int Webmenuban = 0;
double Lastride = -1e9;
static int Tapvan = 0, Tapx = 0, Tapy = 0;
extern "C" EMSCRIPTEN_KEEPALIVE void elma_tap( int x, int y ) {
	if( Webmenuban ) { Tapvan = 1; Tapx = x; Tapy = y; return; }
	if( js_now() - Lastride < 400 ) return;
	elma_char( MK_ENTER );
}
// For the page: swipes move the selection only while a menu is up.
extern "C" EMSCRIPTEN_KEEPALIVE int elma_inmenu( void ) { return Webmenuban > 0; }
int webtap( int* px, int* py ) {
	if( !Tapvan ) return 0;
	Tapvan = 0; *px = Tapx; *py = Tapy;
	return 1;
}

static void refreshDI( unsigned char* buffer ) {
	for( int i = 0; i < 256; i++ ) {
		buffer[i] = Keylive[i] | Keylatch[i];
		Keylatch[i] = 0;
	}
}

static const int Buffsize = 30;
static unsigned char Buffer1[256], Buffer2[256];
static int Elsojon = 1;
static int Konvtomb[260];

static void initwkonvtomb( void ) {
	memset( Konvtomb, 0, sizeof( Konvtomb ) );
	const char* digits = "1234567890";
	int dk[10] = { DIK_1, DIK_2, DIK_3, DIK_4, DIK_5, DIK_6, DIK_7, DIK_8, DIK_9, DIK_0 };
	for( int i = 0; i < 10; i++ ) Konvtomb[dk[i]] = digits[i];
	int lk[26] = { DIK_A, DIK_B, DIK_C, DIK_D, DIK_E, DIK_F, DIK_G, DIK_H, DIK_I, DIK_J, DIK_K, DIK_L, DIK_M,
	               DIK_N, DIK_O, DIK_P, DIK_Q, DIK_R, DIK_S, DIK_T, DIK_U, DIK_V, DIK_W, DIK_X, DIK_Y, DIK_Z };
	for( int i = 0; i < 26; i++ ) Konvtomb[lk[i]] = 'a'+i;
	Konvtomb[DIK_SPACE] = ' ';
	Konvtomb[DIK_PERIOD] = '.';
	Konvtomb[DIK_ESCAPE] = MK_ESC;
	Konvtomb[DIK_RETURN] = MK_ENTER;
	Konvtomb[DIK_NUMPADENTER] = MK_ENTER;
	Konvtomb[DIK_UP] = MK_UP;
	Konvtomb[DIK_NUMPAD8] = MK_UP;
	Konvtomb[DIK_DOWN] = MK_DOWN;
	Konvtomb[DIK_NUMPAD2] = MK_DOWN;
	Konvtomb[DIK_LEFT] = MK_LEFT;
	Konvtomb[DIK_NUMPAD4] = MK_LEFT;
	Konvtomb[DIK_RIGHT] = MK_RIGHT;
	Konvtomb[DIK_NUMPAD6] = MK_RIGHT;
	Konvtomb[DIK_PRIOR] = MK_PGUP;
	Konvtomb[DIK_NUMPAD9] = MK_PGUP;
	Konvtomb[DIK_NEXT] = MK_PGDOWN;
	Konvtomb[DIK_NUMPAD3] = MK_PGDOWN;
	Konvtomb[DIK_DELETE] = MK_DEL;
	Konvtomb[DIK_DECIMAL] = MK_DEL;
	Konvtomb[DIK_BACK] = MK_BACKSPACE;
	// Sound volume keys (as in the original):
	Konvtomb[DIK_MINUS] = MK_LEFT;
	Konvtomb[DIK_SUBTRACT] = MK_LEFT;
	Konvtomb[DIK_EQUALS] = MK_RIGHT;
	Konvtomb[DIK_ADD] = MK_RIGHT;
}

void mk_init( void ) {
	memset( Buffer1, 0, 256 ); memset( Buffer2, 0, 256 );
	Charszam = 0;
	Elsojon = 1;
	initwkonvtomb();
}

static void mkw_getDIstate( void ) {
	if( Elsojon ) refreshDI( Buffer1 ); else refreshDI( Buffer2 );
	Elsojon = !Elsojon;
}

static void mkw_setkeydown( void ) {
	unsigned char *buff1, *buff2; // buff2 is the newer one
	if( Elsojon ) { buff1 = Buffer1; buff2 = Buffer2; }
	else { buff1 = Buffer2; buff2 = Buffer1; }
	for( int i = 0; i < 256; i++ ) {
		if( !buff1[i] && buff2[i] && Konvtomb[i] && Charszam < Buffsize ) {
			if( Konvtomb[i] >= 'a' && Konvtomb[i] <= 'z' && (buff2[DIK_LSHIFT] || buff2[DIK_RSHIFT]) )
				Buffer[Charszam] = Konvtomb[i]+'A'-'a';
			else
				Buffer[Charszam] = Konvtomb[i];
			Charszam++;
		}
	}
}

int mk_getextchar( void ) {
	while( 1 ) {
		mv_check();
		if( Charszam > 0 ) {
			int c = Buffer[0];
			for( int i = 0; i < Charszam-1; i++ ) Buffer[i] = Buffer[i+1];
			Charszam--;
			return c;
		}
	}
}
void mk_emptychar( void ) { mv_check(); Charszam = 0; Tapvan = 0; }
int mk_kbhit( void ) { mv_check(); return Charszam > 0; }
int mk_getstate( int kod ) {
	if( kod < 0 || kod > 256 ) { hiba( "mk_getstate-ben kod nem ismert!" ); return 0; }
	return Elsojon ? Buffer2[kod] : Buffer1[kod];
}
int controlaltnyomva( void ) {
	return mk_getstate( DIK_LMENU ) && mk_getstate( DIK_LCONTROL );
}

// ---------------------------------------------------------------- sound
// 11025 Hz 16-bit mono, mixed by the original CustomMixer (W_HHIGH.CPP) in
// 550-sample blocks, the size the DirectSound code used.
static int Dsoundinited = 0;
static int Audiook = 0;
static double Samplesmade = 0;
static const int Blokk = 550;
static short Hangbuff[Blokk];

void initdsound( int secondaryeloir ) {
	secondaryeloir++;
	if( Dsoundinited ) hiba( "78egry78yt7" );
	Dsoundinited = 1;
	if( !Hangenabled ) hiba( "7868t68t" );
	Audiook = 1;
	Samplesmade = -1;
}
void dsoundfinish( void ) { Audiook = 0; }

void hang( void ) {
	if( !Hangenabled || !Audiook ) return;
	double t = js_audio_time(); // seconds of audio played so far, <0 if not running
	if( t < 0 ) return;
	double want = (t + 0.12)*11025.0; // keep ~120 ms queued
	if( Samplesmade < 0 || Samplesmade < t*11025.0 ) Samplesmade = t*11025.0;
	int blocks = 0;
	while( Samplesmade + Blokk <= want && blocks < 8 ) {
		void CustomMixer( void* buffer1, int byteszam1, void* buffer2, int byteszam2, int bitmod16 );
		CustomMixer( Hangbuff, Blokk*2, NULL, 0, 1 );
		js_audio_push( Hangbuff, Blokk );
		Samplesmade += Blokk;
		blocks++;
	}
}
void nullazhangot( void ) { }

// ---------------------------------------------------------------- mouse
static int Lmouselent = 0, Rmouselent = 0;
static int Pmoux = 0, Pmouy = 0;
void getmou( int* px, int* py ) { *px = Pmoux; *py = Pmouy; }
void setmou( int x, int y ) { Pmoux = x; Pmouy = y; }
int getbutbmou( void ) { mv_check(); return Lmouselent; }
int getbutjmou( void ) { mv_check(); return Rmouselent; }

// ---------------------------------------------------------------- loop
void mv_check( int nemkellnyomas ) {
	hang();
	if( js_now() - Lastyield > 15 ) yieldframe();
	int b = js_mouse( &Pmoux, &Pmouy );
	Lmouselent = b & 1;
	Rmouselent = (b & 2) ? 1 : 0;
	mkw_getDIstate();
	if( nemkellnyomas ) return;
	mkw_setkeydown();
}

void invalidateegesz( void );

void mv_exit( char* text ) {
	text = text;
	EM_ASM( { Module.elmaExit(); } );
	while( 1 ) yieldframe();
}

// ---------------------------------------------------------------- errors
static int Hibaban = 0;
static char Tmphibatext[500];

static void directhiba( const char* text1, const char* text2, const char* text3, const char* text4 ) {
	FILE* h = fopen( Hibaban ? "error_b.txt" : "error.txt", "wt" );
	if( h ) {
		fprintf( h, "%s\n", text1 );
		if( text2 ) fprintf( h, "%s\n", text2 );
		if( text3 ) fprintf( h, "%s\n", text3 );
		if( text4 ) fprintf( h, "%s\n", text4 );
		fclose( h );
		js_fs_dirty( "error.txt" );
	}
	printf( "ELMA ERROR: %s | %s | %s | %s\n", text1, text2 ? text2 : "", text3 ? text3 : "", text4 ? text4 : "" );
	if( Hibaban ) return;
	Hibaban = 1;
	if( Margrafikus ) {
		if( text4 && text3 && strlen( text3 ) + strlen( text4 ) < 490 ) {
			strcpy( Tmphibatext, text3 ); strcat( Tmphibatext, " " ); strcat( Tmphibatext, text4 );
			text3 = Tmphibatext;
		}
		void grafikushiba( char* text1, char* text2 = NULL, char* text3 = NULL );
		grafikushiba( (char*)text1, (char*)text2, (char*)text3 );
		while( 1 ) {
			int c = mk_getextchar();
			if( c == MK_ESC || c == MK_ENTER ) break;
		}
	}
	else {
		char text[600];
		snprintf( text, sizeof( text ), "%s %s %s %s", text1, text2 ? text2 : "", text3 ? text3 : "", text4 ? text4 : "" );
		js_message( text );
	}
	mv_exit();
}

void hiba( char* text1, char* text2, char* text3 ) {
	printf( "hiba: %s %s %s\n", text1, text2 ? text2 : "", text3 ? text3 : "" );
	if( access( "message.inf", 0 ) == 0 )
		directhiba( "<<message.inf accessed>>", text1, text2, text3 );
	directhiba( "Sorry, internal error.", text1, text2, text3 );
}

void uzenet( char* text1, char* text2, char* text3 ) {
	if( strstr( text1, "memory" ) && !strstr( text1, "about" ) ) {
		if( access( "message.inf", 0 ) == 0 )
			directhiba( "message.inf accessed\n", text1, text2, text3 );
		directhiba( "Sorry, out of memory!", NULL, NULL, NULL );
	}
	directhiba( text1, text2, text3, NULL );
}

// ---------------------------------------------------------------- main
int main( void ) {
	js_fs_init(); // mounts persistent storage and chdirs into the game folder
	Lastyield = js_now();

	void upgradehakell( void );
	upgradehakell();
	initqopen();
	mk_init();
	Mute = 1;
	void initmenukep1( void );
	void initmenukep2( void );
	initmenukep1();
	mv_check();
	if( access( "noretrac.inf", 0 ) == 0 ) Waitforretrace = 0;
	ddinit();
	initmenukep2();
	mv_main();
	hiba( "WinMain vegere erkezett!" );
	return 0;
}
