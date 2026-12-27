#define API __attribute__((visibility("default")))
#define LOCAL
struct Base {};
class API Derived final : public Base { public: int value; };
class API Plain { int value; };
class API View { public: EXPORT const Item& value() const; };
struct API LOCAL Payload { int value; };
union API Value { int value; };
struct Type {};
class Type object{};
class Type copied = {};
class Type *makeType();
class Forward;
int (parenthesized()) { return 0; }
int ((nested())) { return 0; }
int (*returnPointer())(int) { return nullptr; }
int (&returnReference())[3] { static int values[3]; return values; }
int (*returnArrayPointer())[3] { return nullptr; }
struct Member { int value; };
int Member::* memberPointer() { return &Member::value; }
#define PRIMITIVE_FUNCTION primitiveFunction()
int PRIMITIVE_FUNCTION { return 1; }
#define USER_FUNCTION userFunction()
Type USER_FUNCTION { return Type{}; }
#define ELABORATED_FUNCTION elaboratedFunction()
class Type ELABORATED_FUNCTION { return Type{}; }
Type ordinaryFunction() { return Type{}; }
class Type ordinaryElaboratedFunction() { return {}; }
