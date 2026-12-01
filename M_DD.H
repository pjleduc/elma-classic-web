// m_dd.h
 
class pic8;
class palyaleiro;
class recorder;

// friend functions, declared at namespace scope for standard C++:
class ddpal;
void lassufizre( pic8* ppic, ddpal* ppal );
class ddpal {
	friend void lassufizre( pic8* ppic, ddpal* ppal );
public:
	#ifdef W_95
		void* pddpal;
	#else
		unsigned char* tomb;
	#endif

	ddpal( unsigned char* tomb );
	~ddpal( void );
	void set( void );
};

// Ha igaz, alulrol indul y (kirajz320 allitja igazba):
extern int Locky0_alul; 

unsigned char** lockbackbuffer( int fizikai );
void unlockbackbuffer( void ); // Ki is teszi

unsigned char** lockfrontbuffer( void );
void unlockfrontbuffer( void );


